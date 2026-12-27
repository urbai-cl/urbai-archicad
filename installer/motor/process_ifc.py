"""Fixed, non-agent IFC processor. Outputs contain data, never executable instructions."""
import argparse
from collections import Counter
import hashlib
import json
import platform
from pathlib import Path
try:
    import resource
except ImportError:  # Windows
    resource = None
import struct
import sys
import time


import re

import ifcopenshell
import ifcopenshell.geom
import ifcopenshell.util.element
import ifcopenshell.util.placement
import ifcopenshell.util.shape
import ifcopenshell.util.unit
import numpy as np
import shapely
import shapely.ops

MAX_BYTES = 100 * 1024 * 1024
MAX_PRODUCTS = 100_000
MAX_DERIVED_BYTES = 500 * 1024 * 1024
METRICS_VERSION = 1
# Not part of the building envelope for height/footprint purposes.
NON_BUILDING = ("IfcSite", "IfcSpace", "IfcOpeningElement", "IfcVirtualElement", "IfcAnnotation", "IfcGrid",
                "IfcGeographicElement", "IfcFurnishingElement", "IfcSpatialZone", "IfcBuildingStorey", "IfcBuilding")
AREA_TYPES = ("IfcSlab", "IfcRoof", "IfcSpace", "IfcSite")
PARKING = re.compile(r"estacionamiento|parking|aparcamiento|stall", re.I)
# ponytail: room use comes from names (Name/LongName/ObjectType) in Spanish or English; order matters
# ("Walk in closet" is storage, not a bedroom). Classification Psets (OmniClass, Uniclass) would be more reliable.
SPACE_USES = [
    ("estacionamiento", PARKING), ("bano", re.compile(r"baño|bano|bath|toilet|\bwc\b|aseo", re.I)),
    ("bodega", re.compile(r"bodega|storage|closet|walk.?in|despensa", re.I)), ("dormitorio", re.compile(r"dormitorio|bedroom|habitaci[oó]n", re.I)),
    ("estar", re.compile(r"living|estar|comedor|dining|family", re.I)), ("cocina", re.compile(r"cocina|kitchen", re.I)),
    ("circulacion", re.compile(r"circulaci|pasillo|hall|corridor|foyer|vest[ií]bulo|distribuidor|chiflonera", re.I)),
    ("escalera", re.compile(r"escalera|stair", re.I)), ("logia", re.compile(r"logia|lavander|laundry|utility", re.I)),
    ("terraza", re.compile(r"terraza|balc[oó]n|deck|quincho", re.I)), ("oficina", re.compile(r"oficina|office|escritorio", re.I)),
    ("aula", re.compile(r"\baula|sala de clase|classroom", re.I)), ("tecnico", re.compile(r"t[eé]cnic|m[aá]quinas|shaft|el[eé]ctric", re.I)),
]
# OGUC 1.1.2 "local habitable": rooms for people to stay in (kitchens, bathrooms and laundries are ventilated per 4.1.3 instead).
HABITABLE = {"dormitorio", "estar", "oficina", "aula"}
STRUCTURAL = ("IfcColumn", "IfcBeam", "IfcFooting", "IfcPile", "IfcMember")
# OGUC 4.1.1 also limits the clear height under beams and horizontal runs (pipes, ducts, cable trays) that hang into a room.
OBSTRUCTIONS = ("IfcBeam", "IfcMember", "IfcFlowSegment")
ACCESSIBLE = re.compile(r"accesib|discapac|universal|silla de ruedas|wheelchair|handicap", re.I)


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, default=str), encoding="utf-8")


def measure(value, unit, source, approximate=False, note=None, element=None, instances=None):
    if value is None:
        return None
    result = {"value": float(value), "unit": unit, "source": source, "approximate": approximate}
    if note:
        result["note"] = note
    if element:
        result["element"] = element
    if instances:
        result["instances"] = instances
    return result


# ponytail: capped so a model with thousands of walls doesn't bloat metrics.json; the worst values come first.
MAX_INSTANCES = 300


def each(rows, worst=min):
    """Every element behind a measure with its own value, worst first, so the app can compare each one with the limit."""
    rows = sorted(rows, key=lambda r: r[0], reverse=worst is max)[:MAX_INSTANCES]
    return [{**ref(p["p"] if isinstance(p, dict) else p), "value": float(v)} for v, p in rows]


def number(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0 else None


def fmt(value, digits=2):
    text = f"{value:,.{digits}f}".replace(",", "_").replace(".", ",").replace("_", ".")
    return text.rstrip("0").rstrip(",") if "," in text else text


def ref(product):
    """IFC element behind a measure, so the result can be located in the model."""
    parent = ifcopenshell.util.element.get_container(product) or ifcopenshell.util.element.get_aggregate(product)
    return {"type": product.is_a(), "guid": product.GlobalId,
            "name": " ".join(str(v) for v in (product.Name, getattr(product, "LongName", None)) if v) or None,
            "storey": parent.Name if parent is not None and parent.is_a("IfcBuildingStorey") else None}


def space_use(space):
    if getattr(space, "PredefinedType", None) == "PARKING":
        return "estacionamiento"
    text = " ".join(str(v) for v in (space.Name, getattr(space, "LongName", None), space.ObjectType) if v)
    return next((use for use, pattern in SPACE_USES if pattern.search(text)), None)


def materials(product):
    try:
        return [m.Name for m in ifcopenshell.util.element.get_materials(product) if m.Name]
    except Exception:
        return []


def quantity(psets, names, keys):
    for pset in names:
        for key in keys:
            value = psets.get(pset, {}).get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool) and value > 0:
                return value
    return None


def flight_dimensions(world, faces):
    """Only measure consecutive, horizontal, rectangular steps on a straight run."""
    triangles = world[faces]
    normals = np.cross(triangles[:, 1]-triangles[:, 0], triangles[:, 2]-triangles[:, 0])
    flat = triangles[(np.ptp(triangles[:, :, 2], axis=1) < 1e-7) & (normals[:, 2] > 1e-9)]
    # Bin coplanar facets only. Use original coordinates for dimensions.
    levels = np.round(flat[:, 0, 2], 7)
    unique = np.unique(levels)
    if not 4 <= len(unique) <= 256:
        return None
    surfaces = []
    for level in unique:
        group = flat[levels == level]
        patch = shapely.union_all(shapely.polygons(group[:, :, :2]))
        if patch.geom_type != "Polygon" or patch.area < 0.01 or patch.area < .995 * patch.minimum_rotated_rectangle.area:
            return None
        surfaces.append((float(group[:, :, 2].mean()), patch))
    # Exclude a terminal landing or bearing only if its dimensions differ.
    area = np.median([p.area for _, p in surfaces[1:-1]])
    for end in (-1, 0):
        if abs(surfaces[end][1].area / area - 1) > .05:
            surfaces.pop(end)
    if len(surfaces) < 4 or any(abs(p.area / area - 1) > .05 for _, p in surfaces):
        return None
    z, patches = zip(*surfaces)
    vectors = np.diff([p.centroid.coords[0] for p in patches], axis=0)
    rises = np.diff(z)
    if np.ptp(rises) > 1e-6 or np.max(np.linalg.norm(vectors - vectors.mean(axis=0), axis=1)) > 1e-6:
        return None
    step = vectors.mean(axis=0)
    going = np.linalg.norm(step)
    if going <= 0 or any(not -.001 <= np.ptp(np.asarray(p.exterior.coords) @ (step / going)) - going <= .05 for p in patches):
        return None
    return float(max(rises)), float(min(np.linalg.norm(vectors, axis=1)))


def stair_metrics(products, psets, footprints, length):
    """Prefer validated runs. Never count the assembly twice or silently drop a missing run."""
    grouped = {}
    for p in products:
        if p.is_a("IfcStair"):
            grouped.setdefault(p, [])
        elif p.is_a("IfcMember") or p.is_a("IfcStairFlight"):
            parent = ifcopenshell.util.element.get_aggregate(p)
            attached = parent and parent.is_a("IfcStair")
            if p.is_a("IfcStairFlight") or (attached and (p.id() in footprints.flights or
                    re.search(r"flight|tramo", p.Name or "", re.I))):
                grouped.setdefault(parent if attached else p, []).append(p)

    def declared(obj, key):
        for name in ("Pset_StairFlightCommon", "Pset_StairCommon"):
            v = number(psets[obj.id()].get(name, {}).get(key))
            if v:
                return v * length
        attr = number(getattr(obj, key, None))
        return attr * length if attr else None

    def dimension(index, name, worst):
        rows = []
        missing = 0
        for parent, members in grouped.items():
            for p in members or [parent]:
                direct = declared(p, name)
                fallback = direct or declared(parent, name)
                geometry = footprints.flights.get(p.id())
                if not geometry and fallback and not direct:
                    # An assembly value cannot verify an individual member.
                    missing += 1
                if not geometry and not fallback:
                    missing += 1
                    continue
                value = geometry[index] if geometry else fallback
                row = dict(**ref(p), value=value, source="geometry" if geometry else "declared")
                if geometry and fallback and abs(value - fallback) > 1e-6:
                    row["declared_value"] = fallback
                rows.append(row)
        if not rows:
            return None
        rows.sort(key=lambda r: (r["value"] if worst == min else -r["value"], r["guid"]))
        first = rows[0]
        metric = measure(first["value"], "m", first["source"], instances=rows[:MAX_INSTANCES],
                         element={k: first[k] for k in ("guid", "type", "name", "storey")})
        if missing or len(rows) > MAX_INSTANCES:
            metric["partial"] = True
        return metric
    return dimension(0, "RiserHeight", max), dimension(1, "TreadLength", min)


class Footprints:
    """World-space z range and plan projection per product, gathered while exporting the GLB."""

    def __init__(self):
        self.z, self.plan, self.skipped = {}, {}, 0
        self.flights, self.widths = {}, {}

    def add(self, shape, product):
        verts = np.asarray(shape.geometry.verts, dtype=float).reshape(-1, 3)
        if not len(verts):
            return
        matrix = np.asarray(ifcopenshell.util.shape.get_shape_matrix(shape), dtype=float)
        world = verts @ matrix[:3, :3].T + matrix[:3, 3]
        self.z[product.id()] = (float(world[:, 2].min()), float(world[:, 2].max()))
        if product.is_a("IfcDoor"):
            # Local X is nominal overall width, never proof of clear passage.
            width, depth, height = np.ptp(verts, axis=0)
            if width > 0 and depth < width and height > 0:
                self.widths[product.id()] = float(width)
        if product.is_a() in ("IfcStairFlight", "IfcStair") or (
                product.is_a("IfcMember") and (parent := ifcopenshell.util.element.get_aggregate(product))
                and parent.is_a("IfcStair")):
            try:
                dims = flight_dimensions(world, np.asarray(shape.geometry.faces, dtype=int).reshape(-1, 3))
            except (ValueError, shapely.errors.GEOSException):
                dims = None  # Unsupported mesh. Keep the projection and declared properties.
            if dims:
                self.flights[product.id()] = dims
        if product.is_a() in AREA_TYPES:
            faces = np.asarray(shape.geometry.faces, dtype=int).reshape(-1, 3)
            triangles = shapely.polygons(world[faces][:, :, :2])
            triangles = triangles[shapely.area(triangles) > 1e-6]
            self.plan[product.id()] = shapely.union_all(triangles) if len(triangles) else None
        else:
            # ponytail: convex hull per element overestimates L-shaped walls/beams; switch to the
            # triangle union used for slabs if footprints need to be exact.
            self.plan[product.id()] = shapely.MultiPoint(world[:, :2]).convex_hull


def compute_metrics(model, products, psets, footprints):
    length = ifcopenshell.util.unit.calculate_unit_scale(model)
    try:
        area_unit = ifcopenshell.util.unit.calculate_unit_scale(model, "AREAUNIT")
    except Exception:
        area_unit = length * length
    by_type = lambda *names: [p for p in products if p.is_a() in names or any(p.is_a(n) for n in names)]
    notes = []

    storeys = []
    for storey in by_type("IfcBuildingStorey"):
        try:
            elevation = float(ifcopenshell.util.placement.get_local_placement(storey.ObjectPlacement)[2][3]) * length
        except Exception:
            elevation = (storey.Elevation or 0) * length
        above = psets[storey.id()].get("Pset_BuildingStoreyCommon", {}).get("AboveGround")
        storeys.append({"guid": storey.GlobalId, "id": storey.id(), "name": storey.Name,
                        "elevation_m": elevation,
                        "above_ground": above if isinstance(above, bool) else elevation > -0.05})
    storeys.sort(key=lambda s: s["elevation_m"])
    above = [s for s in storeys if s["above_ground"]]
    ground = above[0]["elevation_m"] if above else (storeys[-1]["elevation_m"] if storeys else 0.0)
    if footprints.skipped:
        notes.append(f"{footprints.skipped} elementos con geometría no se pudieron medir.")
    if not storeys:
        notes.append("El modelo no tiene pisos (IfcBuildingStorey); la referencia de terreno es la cota 0.")

    building = [p for p in products if p.id() in footprints.z and not any(p.is_a(t) for t in NON_BUILDING)]
    top = max((footprints.z[p.id()][1] for p in building), default=None)
    height = measure(top - ground if top is not None else None, "m", "geometry",
                     note=f"Desde la cota {ground:.2f} m del piso más bajo sobre terreno hasta el punto más alto del edificio.")

    # Locate only the products defining the maximum, never every building element.
    if height:
        height["instances"] = each([(top - ground, p) for p in building if abs(footprints.z[p.id()][1] - top) < 1e-6])

    over_ground = [footprints.plan[p.id()] for p in building
                   if footprints.plan.get(p.id()) is not None and footprints.z[p.id()][1] > ground + 0.01]
    footprint_shape = shapely.union_all(over_ground) if over_ground else None
    footprint = measure(footprint_shape.area if footprint_shape is not None else None, "m2", "geometry", approximate=True,
                        note="Proyección en planta de los elementos sobre terreno; no descuenta aleros ni salientes permitidos.")

    contained = {}
    for product in products:
        container = ifcopenshell.util.element.get_container(product)
        if container is not None:
            contained.setdefault(container.id(), []).append(product)
    for storey in storeys:
        declared = quantity(psets[storey["id"]], ("Qto_BuildingStoreyBaseQuantities", "BaseQuantities"), ("GrossFloorArea",))
        if declared:
            storey["gross_area"] = measure(declared * area_unit, "m2", "declared")
            continue
        items = contained.get(storey["id"], [])
        slabs = [footprints.plan.get(p.id()) for p in items if p.is_a("IfcSlab")
                 and getattr(p, "PredefinedType", None) != "ROOF" and footprints.plan.get(p.id()) is not None]
        if slabs:
            storey["gross_area"] = measure(shapely.union_all(slabs).area, "m2", "geometry", approximate=True)
            continue
        spaces = [quantity(psets[p.id()], ("Qto_SpaceBaseQuantities", "BaseQuantities"), ("GrossFloorArea", "NetFloorArea"))
                  for p in items if p.is_a("IfcSpace")]
        spaces = [s for s in spaces if s]
        storey["gross_area"] = measure(sum(spaces) * area_unit, "m2", "declared", approximate=True) if spaces else None
    for storey in storeys:
        storey.pop("id")
    def built(rows):
        measured = [s for s in rows if s.get("gross_area")]
        if not measured:
            return None
        skipped = [s["name"] or s["guid"] for s in rows if not s.get("gross_area")]
        return measure(sum(s["gross_area"]["value"] for s in measured), "m2",
                       "declared" if all(s["gross_area"]["source"] == "declared" for s in measured) else "geometry",
                       approximate=bool(skipped) or any(s["gross_area"]["approximate"] for s in measured),
                       note=f"Niveles sin superficie medible: {', '.join(skipped)}." if skipped else None)

    # ponytail: a level counts as a floor when it has >= 10% of the largest level's area, which
    # drops roof/auxiliary levels; declared Pset data would be needed to count mezzanines correctly.
    largest = max((s["gross_area"]["value"] for s in above if s.get("gross_area")), default=0)
    floors = [s for s in above if s.get("gross_area") and s["gross_area"]["value"] >= largest * 0.1]
    floors_above = measure(len(floors), "u", "geometry", approximate=True,
                           note="Excluye niveles sin losas ni recintos significativos (p. ej. cubierta).") if floors else (
        measure(len(above), "u", "declared", approximate=True, note="Cantidad de IfcBuildingStorey sobre terreno.") if above else None)

    site, setback = None, None
    for item in by_type("IfcSite"):
        declared = quantity(psets[item.id()], ("Qto_SiteBaseQuantities", "BaseQuantities"), ("GrossArea",))
        shape = footprints.plan.get(item.id())
        if declared:
            site = measure(declared * area_unit, "m2", "declared")
        elif shape is not None and shape.area > 1:
            site = measure(shape.area, "m2", "geometry", approximate=True, note="Proyección de la geometría de IfcSite.")
        if shape is not None and shape.area > 1 and footprint_shape is not None and shape.covers(footprint_shape):
            setback = measure(shape.exterior.distance(footprint_shape) if shape.geom_type == "Polygon"
                              else shape.boundary.distance(footprint_shape), "m", "geometry", approximate=True,
                              note="Distancia mínima entre la huella y el borde de IfcSite.")
        if site:
            break

    parking = [p for p in by_type("IfcSpace") if getattr(p, "PredefinedType", None) == "PARKING"
               or PARKING.search(" ".join(str(v) for v in (p.Name, getattr(p, "LongName", None), p.ObjectType) if v))]
    doors = []
    for door in by_type("IfcDoor"):
        declared_width = number(getattr(door, "OverallWidth", None))
        width = footprints.widths.get(door.id())
        if declared_width or width:
            row = dict(**ref(door), value=declared_width * length if declared_width else width,
                       source="declared" if declared_width else "geometry")
            if declared_width and width and abs(width - row["value"]) > 1e-6:
                row["geometry_value"] = width
            doors.append(row)
    doors.sort(key=lambda r: (r["value"], r["guid"]))
    door_width = None
    if doors:
        door_width = measure(doors[0]["value"], "m", doors[0]["source"], approximate=True,
                             instances=doors[:MAX_INSTANCES],
                             element={k: doors[0][k] for k in ("guid", "type", "name", "storey")})
        if len(by_type("IfcDoor")) > len(doors[:MAX_INSTANCES]):
            door_width["partial"] = True
    rise, going = stair_metrics(products, psets, footprints, length)
    spaces = []
    for space in by_type("IfcSpace"):
        ps, plan = psets[space.id()], footprints.plan.get(space.id())
        declared = quantity(ps, ("Qto_SpaceBaseQuantities", "BaseQuantities"), ("FinishCeilingHeight", "Height"))
        low_high = footprints.z.get(space.id())
        area = quantity(ps, ("Qto_SpaceBaseQuantities", "BaseQuantities"), ("NetFloorArea", "GrossFloorArea"))
        spaces.append({
            "p": space, "use": space_use(space), "plan": plan if plan is not None and plan.area > 0.1 else None, "z": low_high,
            "height": (declared * length, "declared") if declared else ((low_high[1] - low_high[0], "geometry") if low_high else None),
            "area": area * area_unit if area else (plan.area if plan is not None and plan.area > 0.1 else None),
            "occupancy": number(ps.get("Pset_SpaceOccupancyRequirements", {}).get("OccupancyNumber")), "windows": [],
        })
    habitable = [s for s in spaces if s["use"] in HABITABLE]
    # The lowest habitable room is what OGUC 4.1.1 limits; without room uses, every space is a proxy.
    rooms = [s for s in habitable or spaces if s["height"]]
    lowest = min(rooms, key=lambda s: s["height"][0], default=None)

    room_height = None
    if lowest:
        readings = []
        for room in sorted(rooms, key=lambda r: (r["height"][0], r["p"].GlobalId)):
            value, source = room["height"]
            row = dict(**ref(room["p"]), value=value, source=source)
            if source == "declared" and room["z"]:
                extent = room["z"][1] - room["z"][0]
                if extent > 0 and abs(extent - value) > 1e-6:
                    row["geometry_value"] = extent
            readings.append(row)
        room_height = measure(lowest["height"][0], "m", lowest["height"][1],
                              approximate=lowest["height"][1] == "geometry" or not habitable,
                              element=ref(lowest["p"]), instances=readings[:MAX_INSTANCES])
        if len(habitable or spaces) > len(readings[:MAX_INSTANCES]):
            room_height["partial"] = True

    windows = []
    for window in by_type("IfcWindow"):
        common = psets[window.id()].get("Pset_WindowCommon", {})
        width, tall = number(getattr(window, "OverallWidth", None)), number(getattr(window, "OverallHeight", None))
        windows.append({"p": window, "area": width * tall * length * length if width and tall else None,
                        "u": number(common.get("ThermalTransmittance")), "external": common.get("IsExternal") is not False})
    by_id = {s["p"].id(): s for s in spaces}
    bounded = {}
    for boundary in model.by_type("IfcRelSpaceBoundary"):
        element, space = boundary.RelatedBuildingElement, boundary.RelatingSpace
        if element is not None and space is not None and element.is_a("IfcWindow") and space.id() in by_id:
            bounded.setdefault(element.id(), set()).add(space.id())
    # ponytail: without IfcRelSpaceBoundary a window belongs to every room within 0.5 m of it in plan and
    # overlapping in height; good enough to flag rooms without windows, not to certify ventilation areas.
    geometric = not bounded
    for window in windows:
        if not window["external"]:
            continue
        hull, z = footprints.plan.get(window["p"].id()), footprints.z.get(window["p"].id())
        for space in spaces:
            if bounded:
                touches = space["p"].id() in bounded.get(window["p"].id(), ())
            else:
                touches = (hull is not None and z and space["plan"] is not None and space["z"]
                           and z[0] < space["z"][1] and z[1] > space["z"][0] and hull.distance(space["plan"]) <= 0.5)
            if touches:
                space["windows"].append(window)
    label = lambda s: ref(s["p"])["name"] or s["p"].GlobalId
    windowless = [s for s in habitable if not s["windows"]]
    # OGUC 4.1.2 asks bedrooms for a free distance perpendicular to the window. ponytail: the shorter side of the room
    # bounds it for rectangular rooms (closets are not deducted); the window wall's normal would make it exact.
    bedroom_widths = [(min(shapely.length(shapely.linestrings(np.asarray(r.exterior.coords)[i:i + 2])) for i in range(2)), s)
                      for s in habitable if s["use"] == "dormitorio" and s["plan"] is not None
                      for r in [s["plan"].minimum_rotated_rectangle]]
    ratios = [(sum(w["area"] or 0 for w in s["windows"]) / s["area"], s) for s in habitable if s["area"] and s["windows"]]

    railings = [(psets[r.id()].get("Pset_RailingCommon", {}).get("Height"), r) for r in by_type("IfcRailing")]
    railings = [(h * length, r) for h, r in railings if number(h)]
    try:
        radians = ifcopenshell.util.unit.calculate_unit_scale(model, "PLANEANGLEUNIT")
    except Exception:
        radians = 1.0
    slopes = []
    for ramp in by_type("IfcRampFlight", "IfcRamp"):
        ps = psets[ramp.id()]
        slope = number(ps.get("Pset_RampFlightCommon", {}).get("Slope")) or number(ps.get("Pset_RampCommon", {}).get("RequiredSlope"))
        if slope:
            slopes.append((np.tan(slope * radians) * 100, ramp))
    corridors, turns = [], []
    for space in spaces:
        if space["use"] != "circulacion" or space["plan"] is None:
            continue
        # Largest piece, without slivers thinner than 0.2 m (door jamb recesses) that would inflate the perimeter.
        plan = max(getattr(space["plan"], "geoms", [space["plan"]]), key=lambda g: g.area)
        plan = max(getattr(cleaned := plan.buffer(-0.1).buffer(0.1, join_style="mitre"), "geoms", [cleaned]), key=lambda g: g.area, default=plan)
        if plan.is_empty or plan.area < 0.1:
            continue
        rectangle = plan.minimum_rotated_rectangle
        side = min(shapely.length(shapely.linestrings(np.asarray(rectangle.exterior.coords)[i:i + 2])) for i in range(2))
        # Width from area and perimeter: exact for rectangles and for L runs of constant width, where the
        # enclosing rectangle overestimates. A run that fills < 85 % of that rectangle changes direction.
        perimeter, area = plan.length, plan.area
        corridors.append((min(side, (perimeter - np.sqrt(max(perimeter ** 2 - 16 * area, 0))) / 4), space))
        if area < 0.85 * rectangle.area:
            # Turning space: diameter of the largest circle that fits in the corridor.
            turns.append((2 * shapely.ops.polylabel(plan, tolerance=0.01).distance(plan.exterior), space))

    obstructions = [p for p in by_type(*OBSTRUCTIONS) if footprints.plan.get(p.id()) is not None
                    and footprints.z[p.id()][1] - footprints.z[p.id()][0] < 0.8]
    under = {}
    if obstructions:
        tree = shapely.STRtree([footprints.plan[p.id()] for p in obstructions])
        for room in rooms:
            if room["plan"] is None or not room["z"]:
                continue
            floor, ceiling = room["z"]
            for index in tree.query(room["plan"], predicate="intersects"):
                product = obstructions[index]
                bottom = footprints.z[product.id()][0]
                # ponytail: only what hangs between 1 m above the floor and the room's ceiling; elements under the floor
                # or above a modelled ceiling don't reduce the clear height.
                if floor + 1.0 < bottom < ceiling - 0.02 and footprints.plan[product.id()].intersection(room["plan"]).area > 0.01:
                    if product.id() not in under or bottom - floor < under[product.id()][0]:
                        under[product.id()] = (bottom - floor, product)

    def common(product):
        name = next((n for n in psets[product.id()] if n.startswith("Pset_") and n.endswith("Common")), None)
        return psets[product.id()].get(name, {}) if name else {}

    def worst_u(items, label):
        declared = [(number(common(p).get("ThermalTransmittance")), p) for p in items]
        found = [(u, p) for u, p in declared if u]
        if not found:
            return None, f"{label}: U sin declarar ({len(items)})" if items else None
        u, p = max(found, key=lambda x: x[0])
        return (measure(u, "W/m2K", "declared", element=ref(p), note=f"Peor valor declarado; {len(found)} de {len(items)} con U.", instances=each(found, max)),
                f"{label}: U declarado en {len(found)} de {len(items)} (máximo {fmt(u)} W/m²K)")

    walls = by_type("IfcWall")
    external_walls = [w for w in walls if common(w).get("IsExternal") is True]
    roofs = by_type("IfcRoof") + [s for s in by_type("IfcSlab") if getattr(s, "PredefinedType", None) == "ROOF"]
    wall_u, wall_text = worst_u(external_walls, "Muros exteriores")
    roof_u, roof_text = worst_u(roofs, "Techumbre")
    window_u, window_text = worst_u([w["p"] for w in windows if w["external"]], "Ventanas exteriores")
    door_u, door_text = worst_u([d for d in by_type("IfcDoor") if common(d).get("IsExternal") is True], "Puertas exteriores")

    def declared(prop, types):
        parts = []
        for ifc_type, name in types:
            items = by_type(ifc_type)
            if not items:
                continue
            values = Counter(str(common(p).get(prop)) for p in items if common(p).get(prop) not in (None, ""))
            shown = ", ".join(v for v, _ in values.most_common(3))
            parts.append(f"{name} {sum(values.values())} de {len(items)}{f' ({shown})' if shown else ''}")
        return "; ".join(parts)

    fire = declared("FireRating", [("IfcWall", "muros"), ("IfcSlab", "losas"), ("IfcColumn", "pilares"), ("IfcBeam", "vigas"), ("IfcDoor", "puertas"), ("IfcWindow", "ventanas")])
    acoustic = declared("AcousticRating", [("IfcWall", "muros"), ("IfcSlab", "losas"), ("IfcDoor", "puertas"), ("IfcWindow", "ventanas")])
    structural = by_type(*STRUCTURAL) + [p for p in by_type("IfcWall", "IfcSlab") if common(p).get("LoadBearing") is True]
    kinds = Counter(p.is_a().replace("StandardCase", "") for p in structural)
    material_names = Counter(m for p in structural for m in materials(p)[:1])
    no_material = sum(1 for p in structural if not materials(p))
    undeclared = sum(1 for p in by_type("IfcWall", "IfcSlab", *STRUCTURAL) if common(p).get("LoadBearing") is None)
    installations = Counter(p.is_a() for p in by_type("IfcDistributionElement"))
    uses = {}
    for space in spaces:
        row = uses.setdefault(space["use"] or "sin_uso", {"count": 0, "area": 0.0})
        row["count"] += 1
        row["area"] = row["area"] + (space["area"] or 0)
    occupancy = sum(s["occupancy"] or 0 for s in spaces)
    flagged = [common(p).get("HandicapAccessible") for p in by_type("IfcDoor", "IfcStair", "IfcRamp", "IfcSpace")]
    accessible = sum(1 for v in flagged if v is True)
    named_accessible = sum(1 for p in by_type("IfcSpace", "IfcDoor", "IfcRamp")
                           if ACCESSIBLE.search(" ".join(str(v) for v in (p.Name, getattr(p, "LongName", None), p.ObjectType) if v)))
    exits = [p for p in by_type("IfcDoor") if common(p).get("FireExit") is True]
    join = lambda rows: ", ".join(rows)
    kinds_text = join(f"{n} {t[3:]}" for t, n in kinds.most_common())
    materials_text = join(f"{m} ({n})" for m, n in material_names.most_common(3))
    uses_text = join(f"{v['count']} {k.replace('_', ' ')}" for k, v in uses.items())
    areas_text = join(f"{k.replace('_', ' ')} {fmt(v['area'])} m²" for k, v in uses.items() if v["area"])
    worst_ratio = min(ratios, key=lambda r: r[0]) if ratios else None
    evidence = {
        "thermal": "; ".join(t for t in (wall_text, roof_text, window_text, door_text) if t) + ". La zona térmica depende de la comuna.",
        "fire": f"Resistencia al fuego (FireRating) declarada en: {fire}." if fire else None,
        "acoustic": f"Aislación acústica (AcousticRating) declarada en: {acoustic}." if acoustic else None,
        "structure": (f"Elementos estructurales: {kinds_text}" + (f"; materiales: {materials_text}" if materials_text else "")
                      + f"; {no_material} sin material; {undeclared} muros, losas o elementos sin LoadBearing.") if structural else None,
        "installations": "Instalaciones modeladas: " + join(f"{n} {t[3:]}" for t, n in installations.most_common(4)) + "." if installations else None,
        "accessibility": f"Puertas: ancho mínimo {fmt(doors[0]['value'])} m; {accessible} elementos con HandicapAccessible; "
                         f"{len(by_type('IfcRamp', 'IfcRampFlight'))} rampas; {len(by_type('IfcTransportElement'))} ascensores." if doors else None,
        "evacuation": f"{len(by_type('IfcStair'))} escaleras; {len(exits)} puertas de escape (FireExit); "
                      f"{f'pasillo más angosto {fmt(min(corridors, key=lambda c: c[0])[0])} m (aprox.)' if corridors else 'sin recintos de circulación medibles'}.",
        "habitability": (f"{len(spaces)} recintos ({uses_text}); {len(habitable)} habitables"
                         + (f", {len(windowless)} sin ventana exterior" if windows and habitable else "") + ".") if spaces else None,
        "light_ventilation": (f"Ventanas exteriores: {sum(w['external'] for w in windows)}; recintos habitables con ventana: {len(habitable) - len(windowless)} de {len(habitable)}"
                              + (f"; relación ventana/piso mínima {fmt(worst_ratio[0] * 100, 0)} % ({label(worst_ratio[1])})" if worst_ratio else "") + ".") if windows and habitable else None,
        "surfaces": f"Superficie por uso: {areas_text}." if areas_text else None,
        "identification": f"Carga de ocupación declarada en los recintos: {fmt(occupancy, 0)} personas." if occupancy else None,
    }

    has = lambda prop, *types: any(common(p).get(prop) not in (None, "") for p in by_type(*types))
    gaps = [label for label, missing in (
        ("Uso de los recintos (nombre reconocible en IfcSpace)", spaces and not any(s["use"] for s in spaces)),
        ("Transmitancia térmica de muros exteriores", external_walls and not wall_u),
        ("Transmitancia térmica de techumbre", roofs and not roof_u),
        ("Transmitancia térmica de ventanas", any(w["external"] for w in windows) and not window_u),
        ("Resistencia al fuego (FireRating)", not has("FireRating", "IfcWall", "IfcSlab", "IfcColumn", "IfcBeam")),
        ("Aislación acústica (AcousticRating)", not has("AcousticRating", "IfcWall", "IfcSlab")),
        ("Material de elementos estructurales", no_material),
        ("Condición estructural (LoadBearing)", undeclared),
    ) if missing]

    def lowest_of(rows, unit, source="declared", key=min, approximate=False, note=None):
        if not rows:
            return None
        value, product = key(rows, key=lambda r: r[0])
        return measure(value, unit, source, approximate=approximate, note=note, element=ref(product["p"] if isinstance(product, dict) else product),
                       instances=each(rows, key))

    return {
        "metrics_version": METRICS_VERSION,
        "ground_reference_m": ground,
        "storeys": storeys,
        "storeys_above_ground": floors_above,
        "storeys_below_ground": len(storeys) - len(above),
        "height_above_ground": height,
        "footprint_area": footprint,
        "built_area_total": built(storeys),
        "built_area_above_ground": built(above),
        "site_area": site,
        "min_setback_to_site": setback,
        # Zero parking spaces is indistinguishable from parking not being modelled.
        "parking_spaces": measure(len(parking), "u", "declared") if parking else None,
        "min_door_width": door_width,
        "max_riser_height": rise,
        "min_tread_length": going,
        "min_space_clear_height": room_height,
        "habitable_without_window": measure(len(windowless), "u", "geometry" if geometric else "declared", approximate=geometric,
                                            element=ref(windowless[0]["p"]) if windowless else None, instances=each([(1, s) for s in windowless]),
                                            note=", ".join(label(s) for s in windowless[:10]) or None) if habitable and windows else None,
        "min_bedroom_width": lowest_of(bedroom_widths, "m", "geometry", approximate=True,
                                       note="Lado menor del dormitorio en planta; acota la distancia libre frente a la ventana."),
        "min_corridor_width": lowest_of(corridors, "m", "geometry", approximate=True, note="Ancho libre calculado con el área y el perímetro del recinto de circulación."),
        "corridor_turns": len(turns) if corridors else None,
        "min_corridor_turn_space": lowest_of(turns, "m", "geometry", approximate=True,
                                             note="Diámetro del mayor círculo que cabe en el pasillo con cambio de dirección."),
        "obstructions_modelled": len(obstructions),
        "min_clear_height_under_obstructions": (
            lowest_of(list(under.values()), "m", "geometry", approximate=True,
                      note="Desde el piso del recinto hasta la cara inferior de la viga o instalación que baja del cielo.") if under else
            measure(lowest["height"][0], "m", lowest["height"][1], approximate=True, element=ref(lowest["p"]),
                    note=f"Ninguna de las {len(obstructions)} vigas o instalaciones horizontales baja del cielo de los recintos; se informa la altura libre del recinto más bajo.")
        ) if obstructions and lowest else None,
        "accessibility": {"declared_accessible": accessible, "declared_not_accessible": sum(1 for v in flagged if v is False),
                          "named": named_accessible, "ramps": len(by_type("IfcRamp", "IfcRampFlight")), "elevators": len(by_type("IfcTransportElement"))},
        "min_railing_height": lowest_of(railings, "m"),
        "max_ramp_slope": lowest_of(slopes, "%", key=max),
        "max_wall_u": wall_u, "max_roof_u": roof_u, "max_window_u": window_u,
        "space_uses": uses,
        "occupancy": measure(occupancy, "personas", "declared") if occupancy else None,
        "buildings": len(by_type("IfcBuilding")),
        "evidence": {k: v for k, v in evidence.items() if v},
        "bim_gaps": gaps,
        "spaces": len(by_type("IfcSpace")),
        "notes": notes,
        "limitations": ["Mediciones preliminares a partir del modelo; no son mediciones certificadas.",
                        "La calidad depende de cómo se modelaron pisos, losas, recintos y el sitio."],
    }


def georeference(model):
    """Where the model says it is. Every field is None when the file does not declare it: nothing is assumed.

    true_north_deg is the counter-clockwise rotation (seen from above) that brings the model's Y axis to geographic north.
    map_conversion is exported raw (projected CRS); converting it to latitude/longitude is left to the consumer.
    """
    def degrees(angle):
        if not angle:
            return None
        parts = list(angle) + [0] * 4
        return parts[0] + parts[1] / 60 + parts[2] / 3600 + parts[3] / 3_600_000_000

    site = next(iter(model.by_type("IfcSite")), None)
    north = next((c.TrueNorth.DirectionRatios for c in model.by_type("IfcGeometricRepresentationContext", include_subtypes=False)
                  if c.TrueNorth), None)
    conversion = next(iter(model.by_type("IfcMapConversion")), None) if model.schema != "IFC2X3" else None
    elevation = site.RefElevation if site and isinstance(site.RefElevation, (int, float)) else None
    return {
        "latitude": degrees(site.RefLatitude) if site else None,
        "longitude": degrees(site.RefLongitude) if site else None,
        "elevation": None if elevation is None else elevation * ifcopenshell.util.unit.calculate_unit_scale(model),
        "true_north_deg": float(np.degrees(np.arctan2(north[0], north[1]))) if north and (north[0] or north[1]) else None,
        "map_conversion": {
            "crs": getattr(conversion.TargetCRS, "Name", None), "eastings": conversion.Eastings, "northings": conversion.Northings,
            "orthogonal_height": conversion.OrthogonalHeight, "x_axis_abscissa": conversion.XAxisAbscissa,
            "x_axis_ordinate": conversion.XAxisOrdinate, "scale": conversion.Scale,
        } if conversion else None,
    }


def process(source, output):
    started = time.perf_counter()
    cpu_started = time.process_time()
    if source.stat().st_size > MAX_BYTES:
        raise ValueError("FILE_TOO_LARGE")
    with source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    model = ifcopenshell.open(str(source))
    if model.schema not in ("IFC2X3", "IFC4"):
        raise ValueError("UNSUPPORTED_SCHEMA")
    parsed = time.perf_counter()
    products = model.by_type("IfcProduct")
    if len(products) > MAX_PRODUCTS:
        raise ValueError("TOO_MANY_PRODUCTS")
    guids = Counter(p.GlobalId for p in products)
    elements, diagnostics = [], []
    for product in products:
        guid = product.GlobalId
        try:
            valid_guid = len(guid) == 22 and ifcopenshell.guid.compress(ifcopenshell.guid.expand(guid)) == guid
        except (ValueError, TypeError, IndexError):
            valid_guid = False
        if not valid_guid or guids[guid] > 1:
            diagnostics.append({"code": "INVALID_OR_DUPLICATE_GUID", "express_id": product.id()})
        container = ifcopenshell.util.element.get_container(product)
        # ponytail: one aggregation level (flight -> stair); nested assemblies would need the full ancestor chain.
        parent = ifcopenshell.util.element.get_aggregate(product)
        elements.append({
            "express_id": product.id(), "guid": guid, "persistent_reference": valid_guid and guids[guid] == 1,
            "ifc_type": product.is_a(), "name": product.Name,
            "storey_guid": container.GlobalId if container else None,
            "parent_guid": parent.GlobalId if parent else None,
            "properties_and_quantities": ifcopenshell.util.element.get_psets(product),
        })
    output.mkdir(parents=True, exist_ok=True)
    write_json(output / "elements.json", elements)
    extracted = time.perf_counter()
    settings = ifcopenshell.geom.settings()
    settings.set("apply-default-materials", True)
    settings.set("use-element-guids", True)
    serializer = ifcopenshell.geom.serializers.gltf(str(output / "model.glb"), settings)
    serializer.setFile(model)
    serializer.setUnitNameAndMagnitude("METER", 1.0)
    serializer.writeHeader()
    iterator = ifcopenshell.geom.iterator(settings, model, 2)
    geometry_ids = []
    bounds = {}
    footprints = Footprints()
    if iterator.initialize():
        while True:
            shape = iterator.get()
            serializer.write(shape)
            geometry_ids.append(shape.id)
            try:
                footprints.add(shape, model.by_id(shape.id))
            except Exception:
                footprints.skipped += 1
            # Local bounds are measured in geometry metres, not geographic coordinates.
            vertices = shape.geometry.verts
            if vertices:
                bounds[str(shape.id)] = {
                    "min": [min(vertices[axis::3]) for axis in range(3)],
                    "max": [max(vertices[axis::3]) for axis in range(3)],
                    "transform": list(shape.transformation.matrix),
                }
            if not iterator.next():
                break
    serializer.finalize()
    # The C++ serializer flushes/closes its streams on destruction, not finalize().
    del serializer
    geometric = set(geometry_ids)
    missing = [p.id() for p in products if p.Representation and p.id() not in geometric]
    if missing:
        diagnostics.append({"code": "GEOMETRY_NOT_PROCESSED", "express_ids": missing})
    if not geometric:
        diagnostics.append({"code": "NO_RENDERABLE_GEOMETRY"})
        # IfcOpenShell's empty GLB contains null bufferViews; emit a valid empty scene.
        scene = json.dumps({"asset": {"version": "2.0"}, "scene": 0, "scenes": [{}]}).encode()
        scene += b" " * (-len(scene) % 4)
        (output / "model.glb").write_bytes(struct.pack("<4sII", b"glTF", 2, 20 + len(scene))
                                         + struct.pack("<I4s", len(scene), b"JSON") + scene)
    write_json(output / "viewer-map.json", {
        "elements": [{"express_id": p.id(), "guid": p.GlobalId, "bounds": bounds.get(str(p.id()))}
                     for p in products if p.id() in geometric],
        "note": "GLB node names use element GUIDs; duplicated/invalid GUIDs are not persistent references.",
    })
    try:
        metrics = compute_metrics(model, products, {e["express_id"]: e["properties_and_quantities"] for e in elements}, footprints)
    except Exception as error:
        # Metrics feed the compliance analysis only; the viewer must still be delivered.
        diagnostics.append({"code": "METRICS_FAILED", "error_type": type(error).__name__})
        metrics = {"metrics_version": METRICS_VERSION, "failed": True}
    # Never attach an ambiguous or malformed GlobalId to a finding.
    persistent = {e["guid"] for e in elements if e["persistent_reference"]}
    for metric in metrics.values():
        if not isinstance(metric, dict):
            continue
        if "instances" in metric:
            rows = metric["instances"]
            metric["instances"] = [i for i in rows if i["guid"] in persistent]
            if len(metric["instances"]) != len(rows) and any("source" in i for i in rows):
                metric["partial"] = True
        if "element" in metric and metric["element"]["guid"] not in persistent:
            del metric["element"]
    write_json(output / "metrics.json", metrics)
    completed = time.perf_counter()
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss if resource else 0
    summary = {
        "processor_version": "0.1.0", "ifcopenshell_version": ifcopenshell.version,
        "python_version": platform.python_version(), "schema": model.schema,
        "source_sha256": digest, "source_bytes": source.stat().st_size,
        "products": len(products), "geometry_elements": len(geometric),
        "storeys": len(model.by_type("IfcBuildingStorey")), "spaces": len(model.by_type("IfcSpace")),
        "length_unit_to_metres": ifcopenshell.util.unit.calculate_unit_scale(model),
        "types": dict(Counter(p.is_a() for p in products)), "diagnostics": diagnostics,
        "georeference": georeference(model),
        "metrics": {"parse_seconds": parsed - started, "extract_seconds": extracted - parsed,
                    "geometry_seconds": completed - extracted, "total_seconds": completed - started,
                    "cpu_seconds": time.process_time() - cpu_started,
                    "process_peak_rss_bytes": rss if sys.platform == "darwin" else rss * 1024},
        "artifacts_bytes": {name: (output / name).stat().st_size
                            for name in ("elements.json", "viewer-map.json", "model.glb", "metrics.json")},
        "limitations": ["No normative checks or certified measurements", "RSS is process memory, not billed provisioned memory",
                        "Geometry completeness and GUID mapping must be checked against the source model"],
    }
    if sum(summary["artifacts_bytes"].values()) > MAX_DERIVED_BYTES:
        raise ValueError("DERIVATIVES_TOO_LARGE")
    write_json(output / "summary.json", summary)
    return summary



if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    process(args.input, args.output)

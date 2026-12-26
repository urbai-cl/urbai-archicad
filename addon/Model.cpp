#include "APIEnvir.h"
#include "ACAPinc.h"
#include "Model.hpp"
#include "summary.hpp"
#include "geometry.hpp"
#include <algorithm>
#include <cstdlib>
#include <memory>
#include <set>
#include <cmath>
#include <fstream>
#include <filesystem>
#include "ACAPI/IFCObjectAccessor.hpp"

#ifdef __APPLE__
std::set<std::filesystem::path> demoDocuments();
#else
#include <cstdlib>
static std::set<std::filesystem::path> demoDocuments(){
    wchar_t title[1024]{};
    auto home=_wgetenv(L"USERPROFILE");
    if(!home||!GetWindowTextW(ACAPI_GetMainWindow(),title,1024))return {};
    std::wstring name(title);
    auto end=name.find_last_of(L'.');
    if(end==std::wstring::npos)return {};
    if(end+4<name.size() && name[end+4]!=L' ')return {};
    if(end+4<name.size())name.resize(end+4);
    if(name.find_first_of(L"/\\:")==std::wstring::npos)
        return {std::filesystem::path(home)/L"Downloads"/name};
    return {};
}
#endif

namespace {
using namespace urbai;
struct Kind { API_ElemTypeID id; const char* key; };
constexpr Kind categories[] = {
    {API_DoorID,"door"}, {API_WindowID,"window"}, {API_StairID,"stair"},
    {API_WallID,"wall"}, {API_SlabID,"slab"}, {API_ZoneID,"zone"},
    {API_RoofID,"roof"}, {API_RailingID,"railing"}, {API_ColumnID,"column"},
    {API_BeamID,"beam"}, {API_CurtainWallID,"curtain"}, {API_MorphID,"morph"},
    {API_ObjectID,"object"}
};

void measure(Group& g, const API_Element& e) {
    switch(e.header.type.typeID) {
        case API_DoorID:
            g.add("width", e.door.openingBase.width);
            g.add("height", e.door.openingBase.height);
            break;
        case API_WindowID:
            g.add("width", e.window.openingBase.width);
            g.add("height", e.window.openingBase.height);
            break;
        case API_WallID:
            g.add("height", e.wall.height);
            g.add("thickness", e.wall.thickness);
            break;
        case API_SlabID: g.add("thickness", e.slab.thickness); break;
        case API_ZoneID: g.add("room", e.zone.roomHeight); break;
        case API_StairID:
            g.add("flight", e.stair.flightWidth);
            g.add("rise", e.stair.riserHeight);
            g.add("going", e.stair.treadDepth);
            break;
        default: break;
    }
}

bool demoSession();
std::filesystem::path linkedIfc;
std::string linkedStamp;

std::set<std::string> importedIds(){
    std::set<std::string> sampled;
    auto accessor=IFCAPI::GetObjectAccessor();
    for(auto kind:{API_WallID,API_SlabID,API_ColumnID,API_ObjectID}){
        GS::Array<API_Guid> ids;
        if(ACAPI_Element_GetElemList(kind,&ids)!=NoError)continue;
        int checked=0,found=0;
        for(const auto& id:ids){
            if(++checked>40||found>=8)break;
            API_Elem_Head h{}; h.guid=id;
            if(ACAPI_Element_GetHeader(&h)!=NoError)continue;
            auto object=accessor.CreateElementObjectID(h);
            if(object.IsErr())continue;
            auto external=accessor.GetExternalGlobalId(*object);
            if(external.IsOk()&&external->GetLength()==22){
                sampled.emplace(external->ToCStr().Get());
                ++found;
            }
        }
        // Stop after a sufficient sample of native building elements. Imported
        // library objects may refer to generated parts absent from the STEP file.
        if(sampled.size()>=8)break;
    }
    return sampled;
}

// The IFC importer groups generated library parts below "<stem> - YYYYMMDD_HHMMSS_NN".
// Recover only a basename from objects belonging to the current drawing. Never
// use a directory from the model or search the user's files by extension.
std::set<std::filesystem::path> importCandidates(){
    namespace fs=std::filesystem;
    std::set<fs::path> paths;
#ifdef _WIN32
    const auto* home=_wgetenv(L"USERPROFILE");
#else
    const auto* home=std::getenv("HOME");
#endif
    GS::Array<API_Guid> ids;
    if(!home||ACAPI_Element_GetElemList(API_ObjectID,&ids)!=NoError)return paths;
    std::set<Int32> visited;
    for(const auto& guid:ids){
        if(visited.size()>=32)break;
        API_Element object{};object.header.guid=guid;
        if(ACAPI_Element_Get(&object)!=NoError||!visited.insert(object.object.libInd).second)continue;
        API_LibPart part{};part.index=object.object.libInd;
        auto error=ACAPI_LibraryPart_Get(&part);
        std::unique_ptr<IO::Location> location(part.location);
        if(error!=NoError||!location)continue;
        GS::UniString path;
        if(location->ToPath(&path)!=NoError)continue;
        std::string raw=path.ToCStr(0,MaxUSize,CC_UTF8).Get();
        for(const auto& component:fs::path(std::u8string(raw.begin(),raw.end()))){
            auto name=component.u8string();
            if(name.ends_with(u8".lcf"))name.resize(name.size()-4);
            auto pos=name.rfind(u8" - ");
            if(pos==std::u8string::npos||!pos||name.size()!=pos+21)continue;
            auto suffix=name.substr(pos+3);
            if(suffix[8]!=u8'_'||suffix[15]!=u8'_'||suffix.find_first_not_of(u8"0123456789_")!=std::u8string::npos)continue;
            fs::path file(name.substr(0,pos)+u8".ifc");
            if(file==file.filename()&&!file.has_root_path())paths.insert(fs::path(home)/"Downloads"/file);
        }
    }
    return paths;
}

// Project lifecycle notifications clear the link. Never use a path supplied by JS.
std::filesystem::path activeIfc() {
    API_ProjectInfo project{};
    const bool known=ACAPI_ProjectOperation_Project(&project)==NoError;
    if((known && project.teamwork)||(!known&&!demoSession()))return {};
    auto pathOf=[](const GS::UniString& value){
        std::string utf8=value.ToCStr(0,MaxUSize,CC_UTF8).Get();
        return std::filesystem::path(std::u8string(utf8.begin(),utf8.end()));
    };
    GS::UniString location;
    if(known && project.location && project.location->ToPath(&location)==NoError){
        auto path=pathOf(location);
        if(!urbai::ifcStamp(path).empty())return path;
    }
    if(known && project.projectPath){
        auto path=pathOf(*project.projectPath);
        if(!urbai::ifcStamp(path).empty())return path;
    }
    if(!demoSession())return {};
    if(!linkedIfc.empty()){
        if(ifcStamp(linkedIfc)!=linkedStamp)return {};
        return linkedIfc;
    }
    auto candidates=demoDocuments();
    if(candidates.empty())candidates=importCandidates();
    if(candidates.empty())return {};
    linkedIfc=verifiedIfc(candidates,importedIds());
    linkedStamp=ifcStamp(linkedIfc);
    return linkedIfc;
}
bool demoSession(){return (ACAPI_Licensing_GetProtectionMode() & APIPROT_DEMO_MASK)!=0;}
std::string sourceMetadata(const std::filesystem::path& path) {
    if(path.empty())return {};
    std::ifstream stream(path,std::ios::binary);
    std::string line, subset;
    while(std::getline(stream,line)) {
        if(line.size()>16384) continue;
        if(line.starts_with("ISO-10303-21;") || line.starts_with("FILE_SCHEMA") ||
           (line.starts_with("#") && (line.find("IFCPROJECT(")!=std::string::npos ||
           line.find("IFCSITE(")!=std::string::npos || line.find("IFCBUILDING(")!=std::string::npos ||
           line.find("IFCPOSTALADDRESS(")!=std::string::npos || line.find("IFCRELAGGREGATES(")!=std::string::npos))) {
            if(subset.size()+line.size()>512*1024) return {};
            subset+=line;
            subset+='\n';
        }
    }
    return subset;
}

// Coordinates stay inside the palette. Omit the estimate if any outline is incomplete.
bool readSlab(const API_Element& e,Summary& result,int& budget){
    const auto& poly=e.slab.poly;
    if(poly.nSubPolys<1||poly.nCoords<4||poly.nCoords>budget||poly.nArcs!=0)return false;
    API_ElementMemo memo{};
    struct Cleanup { API_ElementMemo* m; ~Cleanup(){ACAPI_DisposeElemMemoHdls(m);} } cleanup{&memo};
    if(ACAPI_Element_GetMemo(e.header.guid,&memo,APIMemoMask_Polygon)!=NoError||!memo.coords||!memo.pends)return false;
    if(BMGetHandleSize((GSHandle)memo.coords)<(poly.nCoords+1)*sizeof(API_Coord)||
       BMGetHandleSize((GSHandle)memo.pends)<(poly.nSubPolys+1)*sizeof(Int32))return false;
    SlabOutline slab{e.header.floorInd,{}};
    API_Box3D box{};
    if(ACAPI_Element_CalcBounds(&e.header,&box)==NoError&&std::isfinite(box.zMax))slab.top=box.zMax;
    int start=1;
    for(int ring=1;ring<=poly.nSubPolys;++ring){
        const int end=(*memo.pends)[ring];
        if(end>poly.nCoords||end<start+3)return false;
        Ring points;
        for(int k=start;k<=end;++k){
            const auto& v=(*memo.coords)[k];
            if(!std::isfinite(v.x)||!std::isfinite(v.y)||std::abs(v.x)>1e8||std::abs(v.y)>1e8)return false;
            points.push_back({std::llround(v.x*1000),std::llround(v.y*1000)});
        }
        if(points.front()!=points.back())return false;
        points.pop_back();
        slab.rings.push_back(std::move(points));
        start=end+1;
    }
    if(start!=poly.nCoords+1)return false;
    result.outlines.push_back(std::move(slab));
    budget-=poly.nCoords;
    return true;
}

struct Building {
    std::set<short> wallFloors;
    double top=0, slabArea=0, baseArea=0;
    unsigned bounds=0, slabs=0, baseSlabs=0;

    void add(const API_Element& e) {
        const auto type=e.header.type.typeID;
        if(type==API_WallID) wallFloors.insert(e.header.floorInd);
        if(type==API_WallID || type==API_RoofID) {
            API_Box3D box{};
            if(ACAPI_Element_CalcBounds(&e.header,&box)==NoError && std::isfinite(box.zMax)) {
                ++bounds;
                top=std::max(top,box.zMax);
            }
        } else if(type==API_SlabID) {
            API_QuantityPar params{};
            API_ElementQuantity element{};
            API_Quantities quantities{};
            API_QuantitiesMask mask{};
            quantities.elements=&element;
            ACAPI_ELEMENT_QUANTITY_MASK_SET(mask,slab,topSurface);
            if(ACAPI_Element_GetQuantities(e.header.guid,&params,&quantities,&mask)!=NoError) return;
            const double area=element.slab.topSurface;
            if(!std::isfinite(area) || area<=0) return;
            ++slabs;
            slabArea+=area;
            if(e.header.floorInd==0) { ++baseSlabs; baseArea+=area; }
        }
    }
    void finish(Summary& result) const {
        auto number=[&](const char* key)->unsigned {
            auto it=result.groups.find(key);
            return it==result.groups.end()?0:it->second.count;
        };
        if(bounds && bounds==number("wall")+number("roof") && top>0 && top<10000)
            result.stats["topMm"]=std::llround(top*1000);
        if(!wallFloors.empty() && result.groups.at("wall").dimensions.count("height") &&
           static_cast<unsigned>(result.groups.at("wall").dimensions.at("height").valid)==number("wall"))
            result.stats["wallFloors"]=wallFloors.size();
        if(slabs && slabs==number("slab") && slabArea<1e10) {
            result.stats["slabHundredths"]=std::llround(slabArea*100);
            if(baseSlabs) result.stats["baseHundredths"]=std::llround(baseArea*100);
        }
    }
};

// Only report known IFC classes assigned to native objects. Never read an IFC file.
void countClasses(const GS::Array<API_Guid>& ids, Summary& result) {
    if(ids.GetSize()>1500) return;
    auto accessor=IFCAPI::GetObjectAccessor();
    for(const auto& id:ids) {
        API_Elem_Head header{};
        header.guid=id;
        if(ACAPI_Element_GetHeader(&header)!=NoError) continue;
        auto object=accessor.CreateElementObjectID(header);
        if(object.IsErr()) continue;
        auto type=accessor.GetIFCType(*object);
        if(type.IsErr()) continue;
        if(*type=="IfcDoor") ++result.stats["ifcDoors"];
        if(*type=="IfcWindow") ++result.stats["ifcWindows"];
        if(*type=="IfcStair") ++result.stats["ifcStairs"];
    }
}
}

void ResetIfcLink(){
    linkedIfc.clear();
    linkedStamp.clear();
}

std::string ReadModel(bool selection, bool analysis) {
    API_DatabaseInfo db{};
    if (ACAPI_Database_GetCurrentDatabase(&db)!=NoError ||
        (db.typeID!=APIWind_FloorPlanID && db.typeID!=APIWind_3DModelID))
        return R"({"error":"view"})";
    Summary result;
    if (selection) {
        API_SelectionInfo info{};
        GS::Array<API_Neig> items;
        auto status=ACAPI_Selection_Get(&info,&items,false);
        if(info.marquee.coords) BMKillHandle(reinterpret_cast<GSHandle*>(&info.marquee.coords));
        if(status==APIERR_NOSEL || (status==NoError && items.IsEmpty())) return R"({"error":"none"})";
        if(status!=NoError) return R"({"error":"read"})";
        if(items.GetSize()>1000) return R"({"error":"many"})";
        std::set<std::string> seen;
        for(const auto& item:items) {
            if(!seen.emplace(APIGuidToString(item.guid).ToCStr().Get()).second) continue;
            API_Element e{};
            e.header.guid=item.guid;
            if(ACAPI_Element_Get(&e)!=NoError) {++result.skipped; continue;}
            const auto kind=std::find_if(std::begin(categories),std::end(categories),
                [&](auto k){return k.id==e.header.type.typeID;});
            if(kind==std::end(categories)) {++result.skipped; continue;}
            auto& group=result.groups[kind->key];
            ++group.count;
            measure(group,e);
        }
    } else {
        bool native=false;
        if(analysis){
            result.demo=demoSession();
            try {
                auto path=activeIfc();
                result.sourceStamp=urbai::ifcStamp(path);
                result.metadata=sourceMetadata(path);
            } catch (...) { result.sourceStamp.clear(); }
            native=result.demo&&result.sourceStamp.empty();
        }
        int budget=80000;
        API_StoryInfo stories{};
        if(ACAPI_ProjectSetting_GetStorySettings(&stories)==NoError)
            result.levels=stories.lastStory-stories.firstStory+1;
        if(native&&stories.data&&result.levels>0&&result.levels<=500&&
           BMGetHandleSize((GSHandle)stories.data)>=result.levels*sizeof(API_StoryType)){
            for(int i=0;i<result.levels;++i){
                const auto& story=(*stories.data)[i];
                if(std::isfinite(story.level))result.elevations[story.index]=story.level;
            }
            if(result.elevations.size()!=static_cast<size_t>(result.levels))result.elevations.clear();
        }
        if(stories.data) BMKillHandle(reinterpret_cast<GSHandle*>(&stories.data));
        Building building;
        for(auto kind:categories) {
            GS::Array<API_Guid> ids;
            if(ACAPI_Element_GetElemList(kind.id,&ids)!=NoError) return R"({"error":"read"})";
            if(ids.IsEmpty()) continue;
            auto& group=result.groups[kind.key];
            group.count=ids.GetSize();
            // For large projects prefer counts to incomplete extrema or lengthy UI stalls.
            if(analysis && kind.id==API_ObjectID) countClasses(ids,result);
            const bool envelope=analysis && (kind.id==API_WallID || kind.id==API_RoofID || kind.id==API_SlabID);
            if(group.count>(analysis?1500u:500u) || (!envelope && kind.id!=API_DoorID && kind.id!=API_WindowID &&
               kind.id!=API_StairID && kind.id!=API_ZoneID)) continue;
            for(const auto& id:ids) {
                API_Element e{};
                e.header.guid=id;
                if(ACAPI_Element_Get(&e)==NoError && e.header.type.typeID==kind.id) {
                    measure(group,e);
                    if(envelope) building.add(e);
                    if(native&&kind.id==API_SlabID&&budget>0&&!readSlab(e,result,budget))budget=0;
                }
            }
        }
        if(analysis) {
            building.finish(result);
            if(native&&result.groups.count("slab")&&result.outlines.size()!=result.groups.at("slab").count)
                result.outlines.clear();
            API_PlaceInfo place{};
            if(ACAPI_GeoLocation_GetPlaceSets(&place)==NoError) {
                result.latitude=place.latitude;
                result.longitude=place.longitude;
            }
            API_ProjectNoteInfo notes{};
            if(ACAPI_ProjectSetting_GetProjectNotes(&notes)==NoError && notes.street[0]) {
                GS::UniString address(notes.street);
                if(notes.city[0]) { address+=", "; address+=notes.city; }
                result.address=address.ToCStr(0,MaxUSize,CC_UTF8).Get();
            }
        }
    }
    return result.json();
}

#include <cstring>
#include <random>
std::string StartGeometry() {
    namespace fs=std::filesystem;
    fs::path dir;
    std::string failure="temporary";
    try {
        if(!urbai::processorReady())return "processor";
        std::random_device rng;
        auto target=fs::temp_directory_path()/("urbai-"+std::to_string(rng())+"-"+std::to_string(rng()));
        if(!fs::create_directory(target))return "geometry";
        dir=target;
#ifndef _WIN32
        fs::permissions(dir,fs::perms::owner_all);
#endif
        auto file=dir/"project.ifc";
        if(demoSession()){
            failure="demo_ifc";
            const auto source=activeIfc();
            if(source.empty())throw 1;
            failure="ifc_read";
            if(!urbai::snapshotIfc(source,dir))throw 1;
        }else{
            failure="translator";
            GS::Array<API_IFCTranslatorIdentifier> translators;
            if(ACAPI_IFC_GetIFCExportTranslatorsList(translators)!=NoError||translators.IsEmpty())throw 1;
            IO::Location location(GS::UniString(reinterpret_cast<const char*>(file.u8string().c_str()),CC_UTF8));
            API_FileSavePars save{};
            save.fileTypeID=APIFType_IfcFile;
            save.file=&location;
            API_SavePars_Ifc pars{};
            pars.subType=API_IFC;
            pars.elementsToIfcExport=API_EntireProject;
            pars.translatorIdentifier=translators[0];
            failure="export";
            const auto code=ACAPI_ProjectOperation_Save(&save,&pars);
            if(code!=NoError){
                failure=code==APIERR_READONLY?"readonly":code==APIERR_REFUSEDCMD?"refused":"export:"+std::to_string(code);
                throw 1;
            }
        }
        failure="ifc_read";
        if(urbai::ifcStamp(file).empty())throw 1;
        failure="busy";
        if(!urbai::startGeometry(dir))throw 1;
        return "";
    }catch(...){
        if(!dir.empty()){std::error_code ec;fs::remove_all(dir,ec);}
        return failure;
    }
}

// Only fill an empty street. Project Info is a non-undoable Archicad operation.
bool SaveProjectAddress(const std::string& input) {
    auto split=input.find('\n');
    if(split==std::string::npos||split==0||input.size()>1024||input.find('\n',split+1)!=std::string::npos)return false;
    auto encode=[](const std::string& text) {
        if(text.empty()||text.find_first_of("\r\t")!=std::string::npos) return std::string{};
        GS::UniString value(text.c_str(),CC_UTF8);
        std::string bytes=value.ToCStr().Get();
        return GS::UniString(bytes.c_str())==value?bytes:std::string{};
    };
    auto street=encode(input.substr(0,split)),city=encode(input.substr(split+1));
    API_ProjectNoteInfo notes{};
    if(street.empty()||city.empty()||street.size()>=sizeof notes.street||city.size()>=sizeof notes.city)return false;
    auto result=ACAPI_CallCommand(GS::UniString("Urbai - Dirección del proyecto",CC_UTF8),[&]() -> GSErrCode {
        auto status=ACAPI_ProjectSetting_GetProjectNotes(&notes);
        if(status!=NoError)return status;
        if(notes.street[0]||(notes.city[0]&&city!=notes.city))return APIERR_BADPARS;
        std::memcpy(notes.street,street.c_str(),street.size()+1);
        std::memcpy(notes.city,city.c_str(),city.size()+1);
        return ACAPI_ProjectSetting_ChangeProjectNotes(&notes);
    });
    API_ProjectNoteInfo read{};
    return result==NoError && ACAPI_ProjectSetting_GetProjectNotes(&read)==NoError &&
           street==read.street && city==read.city;
}

// Find both native export IDs and original external IDs. Never guess among copies.
const char* LocateElements(const std::string& ids) {
    if(ids.empty() || ids.size()>23*1200 || (ids.size()+1)%23!=0)return "invalid";
    API_DatabaseInfo db{};
    if(ACAPI_Database_GetCurrentDatabase(&db)!=NoError ||
       (db.typeID!=APIWind_FloorPlanID && db.typeID!=APIWind_3DModelID))return "view";
    auto accessor=IFCAPI::GetObjectAccessor();
    GS::Array<API_Guid> targets;
    GS::Array<API_Neig> selection;
    for(size_t pos=0;pos<ids.size();pos+=23){
        auto id=ids.substr(pos,22);
        if((pos && ids[pos-1]!='\n') || id[0]<'0'||id[0]>'3'||
            id.find_first_not_of("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$")!=std::string::npos)return "invalid";
        auto matches=accessor.FindElementsByGlobalId(GS::UniString(id.c_str()));
        if(matches.IsErr() || matches->empty())return "missing";
        if(matches->size()!=1)return "ambiguous";
        auto guid=accessor.GetAPIElementID(*matches->begin());
        if(guid.IsErr())return "missing";
        API_Elem_Head head{};
        head.guid=*guid;
        API_Neig item(*guid);
        if(ACAPI_Element_GetHeader(&head)!=NoError ||
           ACAPI_Element_ElemTypeToNeigID(head.type,item.neigID)!=NoError)return "missing";
        targets.Push(*guid);
        selection.Push(item);
    }
    if(db.typeID==APIWind_FloorPlanID && ACAPI_View_ShowAllIn3D()!=NoError)return "view";
    auto read=[](GS::Array<API_Neig>& items){
        API_SelectionInfo info{};
        auto code=ACAPI_Selection_Get(&info,&items,false);
        if(info.marquee.coords)BMKillHandle(reinterpret_cast<GSHandle*>(&info.marquee.coords));
        return code==APIERR_NOSEL || (code==NoError && (info.typeID==API_SelEmpty || info.typeID==API_SelElems));
    };
    GS::Array<API_Neig> previous,actual;
    if(!read(previous) || ACAPI_Selection_DeselectAll()!=NoError)return "selection";
    if(ACAPI_Selection_Select(selection,true)!=NoError || !read(actual) ||
       !std::all_of(targets.begin(),targets.end(),[&](const auto& guid){
           return std::any_of(actual.begin(),actual.end(),[&](const auto& item){return item.guid==guid;});
       })){
        ACAPI_Selection_DeselectAll();
        if(!previous.IsEmpty())ACAPI_Selection_Select(previous,true);
        return "selection";
    }
    return ACAPI_View_ZoomToElements(&targets)==NoError?"ok":"zoom";
}

#include "summary.hpp"
#include <nlohmann/json.hpp>
#include <cmath>

namespace urbai {
void Group::add(const char* name, double metres) {
    if(!std::isfinite(metres) || metres<0.0005 || metres>10000) return;
    int mm=static_cast<int>(std::round(metres*1000));
    auto& r=dimensions[name];
    if(!r.valid || mm<r.low) r.low=mm;
    if(!r.valid || mm>r.high) r.high=mm;
    ++r.valid;
}
std::string Summary::json() const {
    using nlohmann::json;
    if(groups.empty()) return R"({"error":"unsupported"})";
    json out={{"levels",levels},{"skipped",skipped}};
    if(latitude<=-17 && latitude>=-57 && longitude<=-66 && longitude>=-111)
        out["location"]={{"latitude",latitude},{"longitude",longitude}};
    if(demo)out["demo"]=true;
    // Local bridge only. No element IDs, names or paths.
    for(const auto& [floor,z]:elevations)out["elevations"][std::to_string(floor)]=z;
    for(const auto& slab:outlines)
        out["outlines"].push_back({{"floor",slab.floor},{"rings",slab.rings},{"top",slab.top?json(*slab.top):json(nullptr)}});
    if(!sourceStamp.empty())out["sourceStamp"]=sourceStamp;
    if(!metadata.empty()) out["metadata"]=metadata;
    if(!address.empty()) out["address"]=address;
    if(!stats.empty()) out["stats"]=stats;
    for(const auto& [key,g]:groups) {
        auto& item=out["groups"][key];
        item["count"]=g.count;
        for(const auto& [name,r]:g.dimensions)
            if(static_cast<unsigned>(r.valid)==g.count) item[name]={r.low,r.high};
    }
    return out.dump(-1, ' ', false, json::error_handler_t::replace);
}
}

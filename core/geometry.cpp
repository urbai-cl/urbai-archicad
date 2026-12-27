#include "geometry.hpp"
#include "client.hpp"
#include <fstream>
#include <thread>
#include <cstdlib>
#ifdef _WIN32
#include <windows.h>
#else
#include <spawn.h>
#include <sys/wait.h>
#include <signal.h>
#include <unistd.h>
#include <crt_externs.h>
#endif

namespace urbai {
namespace fs=std::filesystem;
namespace {
fs::path install(){
#ifdef _WIN32
    auto home=_wgetenv(L"USERPROFILE");
#else
    auto home=std::getenv("HOME");
#endif
    if(!home)throw Failure{"processor"};
    return fs::path(home)/".urbai-archicad"/"processor-v1";
}
fs::path interpreter(){
    string line;
    std::ifstream file(install()/"interpreter");
    std::getline(file,line);
    return fs::path(std::u8string(line.begin(),line.end()));
}
bool launch(const fs::path& dir,std::atomic_bool& stop){
    auto python=interpreter(),script=install()/"process_ifc.py",input=dir/"project.ifc",output=dir/"output";
    const auto until=std::chrono::steady_clock::now()+std::chrono::minutes(4);
#ifdef _WIN32
    auto quote=[](const fs::path& p){return L"\""+p.wstring()+L"\"";};
    auto cmd=quote(python)+L" -I "+quote(script)+L" --input "+quote(input)+L" --output "+quote(output);
    STARTUPINFOW si{};si.cb=sizeof(si);
    PROCESS_INFORMATION pi{};
    if(!CreateProcessW(python.c_str(),cmd.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,nullptr,&si,&pi))return false;
    CloseHandle(pi.hThread);
    while(WaitForSingleObject(pi.hProcess,100)==WAIT_TIMEOUT){
        if(stop || std::chrono::steady_clock::now()>until){TerminateProcess(pi.hProcess,1);WaitForSingleObject(pi.hProcess,5000);break;}
    }
    DWORD code=1;
    GetExitCodeProcess(pi.hProcess,&code);
    CloseHandle(pi.hProcess);
    return code==0;
#else
    const char* args[]={python.c_str(),"-I",script.c_str(),"--input",input.c_str(),"--output",output.c_str(),nullptr};
    pid_t pid;
    if(posix_spawn(&pid,python.c_str(),nullptr,nullptr,const_cast<char**>(args),*_NSGetEnviron()))return false;
    int code=0;
    for(;;){
        auto done=waitpid(pid,&code,WNOHANG);
        if(done==pid)return WIFEXITED(code)&&WEXITSTATUS(code)==0;
        if(done<0 && errno!=EINTR)return false;
        if(stop || std::chrono::steady_clock::now()>until){kill(pid,SIGKILL);while(waitpid(pid,&code,0)<0 && errno==EINTR){}return false;}
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
#endif
}
}
string ifcStamp(const fs::path& source){
    std::error_code ec;
    auto ext=source.extension().u8string();
    for(auto& c:ext)if(c>=u8'A'&&c<=u8'Z')c+=32;
    if(!source.is_absolute()||ext!=u8".ifc"||!fs::is_regular_file(source,ec))return {};
    auto size=fs::file_size(source,ec);
    if(ec||!size||size>100u*1024*1024)return {};
    auto stamp=fs::last_write_time(source,ec);
    if(ec)return {};
    return std::to_string(size)+"/"+std::to_string(std::chrono::duration_cast<std::chrono::microseconds>(stamp.time_since_epoch()).count());
}
// Match IFC entity GlobalIds, never names, descriptions or arbitrary text.
fs::path verifiedIfc(const std::set<fs::path>& candidates,const std::set<string>& externalIds){
    if(externalIds.size()<3)return {};
    fs::path selected;
    for(const auto& path:candidates){
        const auto stamp=ifcStamp(path);
        std::error_code ec;
        if(stamp.empty()||fs::is_symlink(path,ec)||ec)continue;
        if(!selected.empty()&&fs::equivalent(selected,path,ec)&&!ec)continue;
        std::ifstream input(path,std::ios::binary);
        string line;
        if(!std::getline(input,line)||!line.starts_with("ISO-10303-21;"))continue;
        auto missing=externalIds;
        while(!missing.empty()&&std::getline(input,line)){
            if(!line.starts_with("#"))continue;
            auto eq=line.find('=');
            if(eq==string::npos)continue;
            auto cls=line.find_first_not_of(" \t",eq+1);
            if(cls==string::npos||line.compare(cls,3,"IFC")!=0)continue;
            auto start=line.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_",cls);
            if(start==string::npos||line.compare(start,2,"('")!=0)continue;
            if(line.size()>start+25&&line.compare(start+24,2,"',")==0)
                missing.erase(line.substr(start+2,22));
        }
        if(!missing.empty()||ifcStamp(path)!=stamp)continue;
        if(!selected.empty())return {};
        selected=path;
    }
    return selected;
}
bool snapshotIfc(const fs::path& source,const fs::path& folder){
    const auto before=ifcStamp(source);
    if(before.empty())return false;
    std::error_code ec;
    return fs::copy_file(source,folder/"project.ifc",ec)&&ifcStamp(source)==before;
}
bool processorReady(){
    auto python=interpreter();
    return python.is_absolute()&&fs::is_regular_file(python)&&fs::is_regular_file(install()/"process_ifc.py");
}
string processGeometry(const fs::path& dir,std::atomic_bool& stop){
    struct Cleanup{fs::path dir;~Cleanup(){std::error_code ec;fs::remove_all(dir,ec);}} cleanup{dir};
    try{
        if(!launch(dir,stop))throw Failure{"geometry"};
        std::ifstream file(dir/"output"/"metrics.json");
        Json raw=Json::parse(file),out=Json::object(), refs=Json::object();
        if(raw.at("metrics_version")!=1||raw.value("failed",false))throw Failure{"geometry"};
        for(auto k:{"storeys_above_ground","height_above_ground","built_area_total","built_area_above_ground",
                    "footprint_area","site_area","min_door_width","max_riser_height","min_tread_length","min_space_clear_height",
                    "min_setback_to_site","parking_spaces","habitable_without_window","min_bedroom_width",
                    "min_corridor_width","min_corridor_turn_space","min_clear_height_under_obstructions",
                    "min_railing_height","max_ramp_slope","max_wall_u","max_roof_u","max_window_u",
                    "storeys_below_ground","spaces","buildings","obstructions_modelled","corridor_turns","occupancy"}){
            auto& m=raw[k];
            if(m.is_number())out[k]=m;
            else if(m.is_object()&&m["value"].is_number())out[k]={{"value",m["value"]},{"unit",m["unit"]},
                {"source",m["source"]},{"approximate",m["approximate"]}};
            if(!out.contains(k)||!out[k].is_object())continue;
            if(m.value("partial",false))out[k]["partial"]=true;
            // Keep identities in local memory. The server classifies the parallel array of numbers.
            auto append=[&](const Json& ref,const Json& value){
                if(!ref.is_object()||!ref.contains("guid")||!ref["guid"].is_string()||
                   !ref.contains("type")||!ref["type"].is_string()||!value.is_number()||
                   value<0||value>10000000)return;
                auto id=ref["guid"].get<string>(),type=ref["type"].get<string>();
                if(id.size()!=22||id[0]<'0'||id[0]>'3'||type.size()>64||type.rfind("Ifc",0)!=0||
                   id.find_first_not_of("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$")!=string::npos)return;
                string key="local:"+string(k)+":"+std::to_string(out[k]["values"].size());
                refs[key]={{"id",id},{"type",type}};
                for(auto field:{"storey","name"})if(ref.contains(field)&&ref[field].is_string()&&ref[field].get_ref<const string&>().size()<=120)
                    refs[key][field]=ref[field];
                if(ref.contains("source") && (ref["source"]=="geometry" || ref["source"]=="declared")){
                    Json detail={{"source",ref["source"]}};
                    for(auto field:{"geometry_value","declared_value"})
                        if(ref.contains(field) && ref[field].is_number())detail[field]=ref[field];
                    out[k]["details"].push_back(detail);
                }
                out[k]["values"].push_back(value);
            };
            if(m["instances"].is_array()){
                for(auto& instance:m["instances"])if(instance.is_object()&&instance.contains("value"))append(instance,instance["value"]);
            }else if(m["element"].is_object())append(m["element"],m["value"]);
        }
        if(out.contains("height_above_ground") && raw["ground_reference_m"].is_number())
            out["ground_reference_m"]=raw["ground_reference_m"];
        if(raw["space_uses"].is_object()){
            for(auto k:{"estacionamiento","bano","bodega","dormitorio","estar","cocina","circulacion",
                        "escalera","logia","terraza","oficina","aula","tecnico","sin_uso"}){
                auto& use=raw["space_uses"][k];
                if(use.is_object()&&use["count"].is_number()&&use["area"].is_number())
                    out["space_uses"][k]={{"area",use["area"]},{"count",use["count"]}};
            }
        }
        if(raw["accessibility"].is_object()){
            for(auto key:{"declared_accessible","named"})
                if(raw["accessibility"][key].is_number_unsigned())
                    out["accessibility"][key]=raw["accessibility"][key];
        }
        // Text evidence stays in the local snapshot, separate from the numeric API payload.
        Json evidence=Json::object();
        if(raw["evidence"].is_object()){
            for(const auto& [key,text]:raw["evidence"].items())
                if(text.is_string() && text.get_ref<const string&>().size()<=4096)evidence[key]=text;
        }
        if(!out.empty())return Json{{"geometry",out},{"references",refs},{"evidence",evidence}}.dump();
    }catch(...){}
    return R"({"error":"geometry"})";
}
}

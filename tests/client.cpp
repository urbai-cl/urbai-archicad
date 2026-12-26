#include "geometry.hpp"
#include <fstream>
#include "client.hpp"
#include "summary.hpp"
#include "worker.hpp"
#include <iostream>
#include <thread>
#include <stdexcept>
using namespace urbai;
static void check(bool ok){if(!ok) throw std::runtime_error("Fallo de contrato");}
int main(){
    Summary example;
    example.latitude=-33.456;
    example.longitude=-70.65;
    example.address="Calle de prueba";
    auto& doors=example.groups["door"];
    doors.count=2;
    doors.add("width",57.3228*0.0254);
    doors.add("width",33.4646*0.0254);
    doors.add("height",2.2);
    doors.add("height",0);
    check(Json::parse(example.json()).at("location").at("latitude")==-33.456);
    example.latitude=0;
    check(!Json::parse(example.json()).contains("location"));
    auto result=Json::parse(example.json()).at("groups").at("door");
    check(result.at("width")==Json::array({850,1456}) && !result.contains("height"));
    example.demo=true;
    example.elevations[0]=0;
    example.outlines.push_back({0,{{{0,0},{1000,0},{0,1000}}}});
    const auto direct=Json::parse(example.json());
    check(direct.at("elevations").at("0")==0&&direct.at("outlines").at(0).at("rings").at(0).size()==3);
    std::atomic_bool stop{false};
    auto os=systemServices(stop);
    check(os.nonce().size()==43);
    check(os.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")=="E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    string saved,opened;
    Json last;
    int asks=0;
    System mock;
    mock.read=[&]{return saved;};
    mock.save=[&](string s){saved=s;};
    mock.open=[&](string url){opened=url;};
    mock.nonce=[] {return "state";};
    mock.challenge=[](string){return "challenge";};
    bool withAnalysis=false;
    mock.authorize=[&](auto build){
        auto url=build("http://127.0.0.1:5000/callback");
        check(url.find(withAnalysis?"scope=normativa%3Aread%20archicad%3Aanalyze&":"scope=normativa%3Aread&")!=string::npos);
        check(url.find("code_challenge_method=S256")!=string::npos);
        return "code=ok&iss=https%3A%2F%2Fwww.urbai.cl&state=state";
    };
    mock.post=[&](string path,string payload,string access,string version)->Response{
        auto req=Json::parse(payload);
        if(path=="/oauth/register") return {201,R"({"client_id":"client"})"};
        if(path=="/oauth/token") {
            check(req.at("resource")==resource && req.at("client_id")=="client");
            if(req.at("grant_type")=="refresh_token") check(req.at("refresh_token")=="secret");
            else check(req.at("code")=="ok");
            if(withAnalysis) return {200,R"({"scope":"normativa:read archicad:analyze","expires_in":3600,"refresh_token":"secret","access_token":"access"})"};
            return {200,R"({"scope":"normativa:read","expires_in":3600,"refresh_token":"secret","access_token":"access"})"};
        }
        if(path=="/api/mcp/archicad") {
            check(access=="access" && req.at("action")=="status" && req.size()==2);
            return {200,R"({"status":"running"})"};
        }
        check(path=="/api/mcp" && access=="access");
        Json result;
        auto method=req.at("method");
        if(method=="initialize") result={{"protocolVersion","2025-11-25"}};
        else {
            check(version=="2025-11-25");
            if(method=="notifications/initialized") return {202,""};
            if(method=="tools/list") {
                for(auto name:{"consultar_saldo","consultar_normativa_nacional","consultar_prc","listar_prc_disponibles"})
                    result["tools"].push_back({{"name",name}});
            } else {
                check(method=="tools/call");
                last=req.at("params");
                Json data={{"consultas_restantes",7}};
                if(last["name"]=="listar_prc_disponibles") data["prc"]=Json::array();
                else if(last["name"]!="consultar_saldo"){
                    ++asks;
                    auto q=last.at("arguments").at("pregunta");
                    if(q=="error") throw Failure{"network"};
                    if(q=="agotado") {
                        result={{"isError",true},{"content",Json::array({{{"text","Ya no tienes consultas disponibles"}}})}};
                    }
                    data["respuesta"]="Respuesta [S1]";
                }
                if(result.empty()) result["structuredContent"]=data;
            }
        }
        return {200,Json{{"id",req.at("id")},{"result",result}}.dump()};
    };
    Client session(mock);
    check(session.execute(R"({"op":"restore"})")["error"]=="auth");
    check(session.execute(R"({"op":"login"})")["consultas_restantes"]==7);
    check(session.execute(R"({"op":"communes"})")["prc"].is_array());
    for(auto source:{"OGUC","LGUC"}){
        auto r=session.execute(Json{{"op","ask"},{"question","¿Pregunta?"},{"source",source}}.dump());
        check(r["respuesta"]=="Respuesta [S1]" && last["arguments"]["documento"]==source);
    }
    session.execute(R"({"op":"ask","source":"PRC","question":"Zona","thread":"id","commune":"Ñuñoa","address":"no enviar"})");
    check(last["name"]=="consultar_prc" && last["arguments"].size()==3 && last["arguments"]["comuna"]=="Ñuñoa");
    check(session.execute(R"({"op":"ask","source":"PRC","question":"Zona","commune":""})")["error"]=="input");
    check(session.execute(R"({"op":"ask","source":"OGUC","question":"error"})")["error"]=="network" && asks==4);
    check(session.execute(R"({"op":"ask","source":"LGUC","question":"agotado"})")["error"]=="empty");
    check(session.execute(R"({"op":"listar_proyectos"})")["error"]=="input");
    session.execute(R"({"op":"billing","url":"https://example.org"})");
    check(opened=="https://www.urbai.cl/app/billing");
    Client restored(mock);
    check(restored.execute(R"({"op":"restore"})")["consultas_restantes"]==7);
    check(restored.execute(R"({"op":"analysis","payload":{"action":"status","id":"test"}})")["status"]=="running");
    restored.execute(R"({"op":"logout"})");
    check(saved.empty());
    withAnalysis=true;
    check(restored.execute(R"({"op":"login","analysis":true})")["consultas_restantes"]==7);
    check(Client(mock).execute(R"({"op":"restore"})")["consultas_restantes"]==7);
    restored.execute(R"({"op":"logout"})");
    mock.authorize=[](auto build){
        build("http://127.0.0.1:5000/callback");
        return "code=ok&iss=https%3A%2F%2Fwww.urbai.cl&state=wrong";
    };
    check(Client(mock).execute(R"({"op":"login"})")["error"]=="auth" && saved.empty());
    check(start(R"({"op":"unknown"})"));
    check(!start(R"({"op":"login"})"));
    string answer;
    for(int i=0;i<100 && answer.empty();++i){
        std::this_thread::sleep_for(std::chrono::milliseconds(5));
        answer=poll();
    }
    check(Json::parse(answer).at("error")=="input");
    {
        namespace fs=std::filesystem;
        auto dir=fs::temp_directory_path()/("urbai-link-"+os.nonce());
        check(fs::create_directory(dir));
        const auto a=dir/"open.ifc",b=dir/"duplicate.ifc";
        const std::set<string> ids{"0000000000000000000001","0000000000000000000002","0000000000000000000003"};
        {
            std::ofstream out(a);
            out<<"ISO-10303-21;\n";
            int i=0;
            for(const auto& id:ids)out<<"#"<<++i<<"= IFCWALL('"<<id<<"',$);\n";
        }
        check(verifiedIfc({a},ids)==a);
        check(verifiedIfc({a},{*ids.begin()}).empty());
        auto unrelated=ids;
        unrelated.emplace("1111111111111111111111");
        check(verifiedIfc({a},unrelated).empty());
        fs::copy_file(a,b);
        check(verifiedIfc({a,b},ids).empty());
        fs::remove_all(dir);
    }
    if(auto fixture=std::getenv("TEST_IFC")){
        namespace fs=std::filesystem;
        auto dir=fs::temp_directory_path()/("urbai-test-"+os.nonce());
        check(fs::create_directory(dir));
        check(ifcStamp("relative.ifc").empty());
        check(!snapshotIfc(dir/"missing.pln",dir));
        if(auto probe=std::getenv("TEST_IMPORTED_IDS")){
            std::ifstream source(probe);
            std::set<string> ids;
            string line;
            while(std::getline(source,line))if(line.size()==45&&line[22]==' ')ids.insert(line.substr(0,22));
            check(ids.size()>=3&&verifiedIfc({fixture},ids)==fs::path(fixture));
        }
        const auto stamp=ifcStamp(fixture);
        check(!stamp.empty()&&snapshotIfc(fixture,dir));
        check(!snapshotIfc(fixture,dir));
        check(ifcStamp(fixture)==stamp);
        check(processorReady()&&startGeometry(dir));
        string data;
        while(data.empty()){
            std::this_thread::sleep_for(std::chrono::milliseconds(50));
            data=poll();
        }
        check(!fs::exists(dir));
        auto model=Json::parse(data).at("geometry");
        check(model.at("ground_reference_m")==0);
        check(model.at("site_area").at("value")==132.513 && model.at("footprint_area").at("value")==2238.683);
        check(model.at("height_above_ground").at("value")==11.64 && model.at("storeys_below_ground")==0);
        check(model.at("built_area_above_ground").at("value")==6758.27 && model.at("storeys_above_ground").at("value")==4);
        check(model.dump().find("guid")==string::npos && model.dump().find("instances")==string::npos);
        auto refs=Json::parse(data).at("references");
        check(model.at("min_door_width").at("values").size()==98);
        check(refs.at("local:min_door_width:0").at("type")=="IfcDoor");
        check(model.dump().find(refs.at("local:min_door_width:0").at("id").get<string>())==string::npos);
        if(auto target=std::getenv("TEST_OUTPUT_METRICS"))std::ofstream(target)<<model.dump();
    }
    shutdown();
    std::cout<<"OK: acceso, saldo, fuentes, alcance, errores, sesión y concurrencia\n";
}

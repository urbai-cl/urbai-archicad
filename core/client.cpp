#include "client.hpp"
#include <map>

namespace urbai {
using Clock = std::chrono::steady_clock;
static Json checked(const Response& r) {
    if (r.status == 401) throw Failure{"auth"};
    if (r.status == 429) throw Failure{"rate"};
    if (r.status < 200 || r.status >= 300) throw Failure{"service"};
    return Json::parse(r.body);
}

string escape(const string& text) {
    static constexpr char hex[] = "0123456789ABCDEF";
    string output;
    for (unsigned char c : text) {
        if ((c>='a'&&c<='z')||(c>='A'&&c<='Z')||(c>='0'&&c<='9')||c=='-'||c=='_'||c=='.'||c=='~')
            output += c;
        else { output += '%'; output += hex[c>>4]; output += hex[c&15]; }
    }
    return output;
}

static string decode(const string& text) {
    string out;
    for (size_t i=0; i<text.size(); ++i) {
        if (text[i]=='%') {
            if (i+2>=text.size() || !std::isxdigit((unsigned char)text[i+1]) ||
                !std::isxdigit((unsigned char)text[i+2])) throw Failure{"auth"};
            out += static_cast<char>(std::stoi(text.substr(i+1,2),nullptr,16));
            i+=2;
        } else out += text[i]=='+' ? ' ' : text[i];
    }
    return out;
}

string authCode(string query, const string& state) {
    std::map<string,string> fields;
    while (!query.empty()) {
        auto end = query.find('&');
        auto item = query.substr(0,end);
        auto eq = item.find('=');
        if (eq==string::npos || !fields.emplace(decode(item.substr(0,eq)),decode(item.substr(eq+1))).second)
            throw Failure{"auth"};
        if (end==string::npos) break;
        query.erase(0,end+1);
    }
    if (fields["state"] != state || fields["iss"] != origin) throw Failure{"auth"};
    if (fields.count("error")) throw Failure{"denied"};
    if (fields["code"].empty()) throw Failure{"auth"};
    return fields["code"];
}

void Client::tokens(const string& client, Json params) {
    params["client_id"] = client;
    params["resource"] = resource;
    auto r = io.post("/oauth/token",params.dump(),"","");
    if (r.status == 400) throw Failure{"auth"};
    Json body = checked(r);
    string token = body.at("access_token"), refresh = body.at("refresh_token");
    if (token.empty() || refresh.empty() || (body.at("scope") != scope && body.at("scope") != "normativa:read archicad:analyze" &&
        body.at("scope") != "normativa:read ifc:read archicad:analyze") ||
        token.find_first_of("\r\n")!=string::npos) throw Failure{"auth"};
    auto ttl = body.at("expires_in").get<int>();
    io.save(Json{{"client",client},{"refresh",refresh}}.dump());
    access = token;
    expiry = Clock::now()+std::chrono::seconds(ttl-60);
    version.clear();
}

void Client::connect(bool analysis) {
    const string verifier = io.nonce(), state = io.nonce();
    string client, redirect;
    string query = io.authorize([&](string callback) {
        redirect = callback;
        Json registration{{"client_name","Urbai para Archicad"},{"redirect_uris",Json::array({redirect})},
                          {"token_endpoint_auth_method","none"}};
        client = checked(io.post("/oauth/register",registration.dump(),"","")).at("client_id").get<string>();
        return string(origin)+"/oauth/authorize?response_type=code&scope=normativa%3Aread"+
            (analysis?"%20archicad%3Aanalyze":"")+"&client_id="+
            escape(client)+"&redirect_uri="+escape(redirect)+"&resource="+escape(resource)+
            "&state="+state+"&code_challenge_method=S256&code_challenge="+io.challenge(verifier);
    });
    tokens(client,{{"grant_type","authorization_code"},{"code",authCode(query,state)},
                   {"redirect_uri",redirect},{"code_verifier",verifier}});
}

void Client::resume() {
    if (!access.empty() && Clock::now()<expiry) return;
    string saved = io.read();
    if (saved.empty()) throw Failure{"auth"};
    Json item = Json::parse(saved);
    tokens(item.at("client"),{{"grant_type","refresh_token"},{"refresh_token",item.at("refresh")}});
}

Json Client::rpc(string method, Json params) {
    Json envelope{{"jsonrpc","2.0"},{"method",method},{"params",params}};
    bool notification = method=="notifications/initialized";
    if (!notification) envelope["id"]=++serial;
    auto r=io.post("/api/mcp",envelope.dump(),access,version);
    if (notification && r.status>=200 && r.status<300) return nullptr;
    Json body=checked(r);
    if (body.value("id",-1)!=serial || body.contains("error")) throw Failure{"protocol"};
    return body.at("result");
}

Json Client::handle(const Json& req) {
    string op=req.at("op");
    if (op=="logout") {
        access.clear(); version.clear(); io.save("");
        return {{"connected",false}};
    }
    if (op=="billing") { io.open(string(origin)+"/app/billing"); return {{"ok",true}}; }
    if (op=="analysis") {
        const auto& payload=req.at("payload");
        const string action=payload.at("action");
        if(action!="prepare" && action!="start" && action!="step" && action!="status") throw Failure{"input"};
        resume();
        const auto response=io.post("/api/mcp/archicad",payload.dump(),access,"");
        if(response.status==401) throw Failure{"auth"};
        if(response.status==429) throw Failure{"rate"};
        auto body=Json::parse(response.body,nullptr,false);
        if(body.is_object() && (body.contains("error") || response.status==200)) return body;
        throw Failure{response.status==404?"deploy":"service"};
    }
    string tool;
    Json args=Json::object();
    if (op=="ask") {
        const string source=req.at("source"), question=req.at("question");
        if (question.empty() || question.size()>4000) throw Failure{"input"};
        args["pregunta"]=question;
        if (req.contains("thread")) args["conversacion_id"]=req.at("thread").get<string>();
        if (source=="PRC") {
            const string commune=req.at("commune");
            if (commune.empty()) throw Failure{"input"};
            tool="consultar_prc"; args["comuna"]=commune;
        } else if (source=="OGUC" || source=="LGUC") {
            tool="consultar_normativa_nacional"; args["documento"]=source;
        } else throw Failure{"input"};
    } else if (op=="communes") tool="listar_prc_disponibles";
    else if (op=="balance" || op=="login" || op=="restore") tool="consultar_saldo";
    else throw Failure{"input"};
    if (op=="login") connect(req.value("analysis",false));
    else resume();
    if (version.empty()) {
        auto hello=rpc("initialize",{{"protocolVersion","2025-11-25"},{"capabilities",Json::object()},
            {"clientInfo",{{"name","urbai-archicad"},{"version","0.5.2"}}}});
        string negotiated=hello.at("protocolVersion");
        if (negotiated!="2025-11-25" && negotiated!="2025-06-18" && negotiated!="2025-03-26")
            throw Failure{"protocol"};
        version=negotiated;
        try {
            rpc("notifications/initialized",Json::object());
            auto catalog=rpc("tools/list",Json::object());
            for (const auto* name : {"consultar_saldo","consultar_normativa_nacional","consultar_prc","listar_prc_disponibles"}) {
                bool found=false;
                for (const auto& entry:catalog.at("tools")) if (entry.at("name")==name) found=true;
                if (!found) throw Failure{"protocol"};
            }
        } catch (...) { version.clear(); throw; }
    }
    auto result=rpc("tools/call",{{"name",tool},{"arguments",args}});
    if (result.value("isError",false)) {
        string message=result.at("content").at(0).at("text");
        if (message.find("no tienes consultas")!=string::npos) throw Failure{"empty"};
        if (message.find("Demasiadas")!=string::npos) throw Failure{"rate"};
        if (message.find("comuna")!=string::npos) throw Failure{"commune"};
        throw Failure{"service"};
    }
    auto data=result.at("structuredContent");
    if (!data.is_object()) throw Failure{"protocol"};
    return data;
}

Json Client::execute(const string& input) {
    try { return handle(Json::parse(input)); }
    catch (const Failure& e) {
        if (e.code=="auth") { access.clear(); version.clear(); }
        return {{"error",e.code}};
    } catch (...) { return {{"error","protocol"}}; }
}
}

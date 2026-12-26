#pragma once
#include <nlohmann/json.hpp>
#include <atomic>
#include <chrono>
#include <functional>
#include <string>

namespace urbai {
using Json = nlohmann::json;
using std::string;
struct Failure { string code; };
struct Response { int status; string body; };
constexpr const char* origin = "https://www.urbai.cl";
constexpr const char* resource = "https://www.urbai.cl/api/mcp";
constexpr const char* scope = "normativa:read";
struct System {
    std::function<Response(string, string, string, string)> post;
    std::function<void(string)> open;
    std::function<string()> read;
    std::function<void(string)> save;
    std::function<string()> nonce;
    std::function<string(string)> challenge;
    std::function<string(std::function<string(string)>)> authorize;
};
System systemServices(std::atomic_bool& stop);
string receiveCode(const System&, std::atomic_bool&, std::function<string(string)>);
string authCode(string query, const string& state);
string escape(const string&);
class Client {
    System io;
    string access, version;
    int serial = 0;
    std::chrono::steady_clock::time_point expiry{};
    Json rpc(string method, Json params);
    void tokens(const string& client, Json params);
    void connect(bool analysis=false);
    void resume();
    Json handle(const Json&);
public:
    explicit Client(System services): io(std::move(services)) {}
    Json execute(const string& input);
};
}

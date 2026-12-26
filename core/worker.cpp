#include "geometry.hpp"
#include "client.hpp"
#include "worker.hpp"
#include <future>
#include <mutex>

namespace urbai {
namespace {
std::atomic_bool stop{false};
std::mutex mutex;
std::unique_ptr<Client> client;
std::future<string> job;
}
bool startGeometry(const std::filesystem::path& folder) {
    std::lock_guard guard(mutex);
    if(job.valid())return false;
    stop=false;
    job=std::async(std::launch::async,[folder]{return processGeometry(folder,stop);});
    return true;
}
bool start(const char* request) {
    std::lock_guard guard(mutex);
    if (job.valid() || !request || std::char_traits<char>::length(request)>128*1024) return false;
    stop = false;
    try {
        if (!client) client=std::make_unique<Client>(systemServices(stop));
        job=std::async(std::launch::async, [input=string(request)] {
            return client->execute(input).dump();
        });
        return true;
    } catch (...) { return false; }
}
const char* poll() {
    std::lock_guard guard(mutex);
    static string out;
    if (!job.valid()) return R"({"error":"expired"})";
    if (job.wait_for(std::chrono::seconds(0))!=std::future_status::ready) return "";
    try { out=job.get(); } catch (...) { return R"({"error":"service"})"; }
    return out.c_str();
}
void cancel() { stop=true; }
void shutdown() {
    std::lock_guard guard(mutex);
    cancel();
    if (job.valid()) { job.wait(); job={}; }
    client.reset();
}
}

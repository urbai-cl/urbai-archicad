#pragma once
// Keep host allocator types out of the network worker.
namespace urbai {
bool start(const char* request);
const char* poll();
void cancel();
void shutdown();
}

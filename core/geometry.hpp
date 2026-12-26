#pragma once
#include <filesystem>
#include <atomic>
#include <set>
#include <string>
namespace urbai {
bool processorReady();
std::filesystem::path verifiedIfc(const std::set<std::filesystem::path>& candidates,
                                  const std::set<std::string>& externalIds);
std::string ifcStamp(const std::filesystem::path& source);
bool snapshotIfc(const std::filesystem::path& source,const std::filesystem::path& folder);
std::string processGeometry(const std::filesystem::path& folder,std::atomic_bool& stop);
bool startGeometry(const std::filesystem::path& folder);
}

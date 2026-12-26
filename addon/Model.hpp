#pragma once
#include <string>

// Only called by the palette on Archicad's main thread.
void ResetIfcLink();
std::string ReadModel(bool selection, bool analysis=false);
std::string StartGeometry();
bool SaveProjectAddress(const std::string& input);
const char* LocateElements(const std::string& ids);

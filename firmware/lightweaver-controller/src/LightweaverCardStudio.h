#pragma once

class WebServer;
class String;

void registerLightweaverCardStudio(WebServer& server);
bool handleLightweaverCardStudioHandoff(WebServer& server, const String& cardId);
bool lightweaverCardStudioMutationsEnabled();
const char* lightweaverCardStudioValidationError();

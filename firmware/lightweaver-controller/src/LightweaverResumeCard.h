#pragma once

// The card's side of LightweaverResume.h: storage, and the calls the rest of
// the card software makes. docs/resume.md

#include <Arduino.h>
#include <ArduinoJson.h>

#include "LightweaverControls.h"
#include "LightweaverTypes.h"

struct LightweaverResumeStart {
  bool use = false;        // carry on with what a person chose
  int16_t lookIndex = -1;  // the kept look, when this project can play it
  bool hold = false;       // stay on that look; the playlist waits
  bool off = false;
};

// Once in setup(), after the project is applied and before the first look.
LightweaverResumeStart lightweaverResumeBegin(bool wiringTest);
// After the first look has started: puts the kept brightness back.
void lightweaverResumeApplyBrightness(const LightweaverResumeStart& start);
void lightweaverResumeTick(uint32_t nowMs);
// The card is about to restart by itself: write what is still waiting.
void lightweaverResumeBeforeRestart();
// The project was cleared: this card belongs to nothing yet.
void lightweaverResumeForget();
// The daily check calls this just before it installs a project with nobody
// there, so a new playlist does not end a look a person chose, and again with
// false when the install did not happen. A project a person saves never does.
bool lightweaverResumeKeepThroughSave(bool keep);

// Notes: only ever called for something a person did.
void lightweaverResumeNoteControl(ControlEventType event);
void lightweaverResumeNoteLook();      // a look, or a playlist verb
void lightweaverResumeNoteMaster();    // WLED `bri`, the dial
void lightweaverResumeNotePower();
void lightweaverResumeNoteRecovery();
// The slider. Read `before` before the change; < 0 when the parts differ. Pass
// -1 when the same request also chose a look.
float lightweaverResumeZoneBrightness();
void lightweaverResumeNoteZoneBrightness(float before);
void lightweaverResumeNoteLookBrightness(float before, float value);

// POST /api/control { "resume": ... }: carry on where another card was.
bool lightweaverResumeTake(const String& look, float brightness, bool held, bool off);

void lightweaverResumeReport(JsonDocument& doc);
void lightweaverResumeWrite(JsonObject out);

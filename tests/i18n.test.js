import test from "node:test";
import assert from "node:assert/strict";
import { getIntlLocale, translate, translations } from "../src/i18n/translations.js";
import { prefsStorageKey } from "../src/hooks/usePreferences.js";

test("all three locales (en, hi, gu) cover required keys and fall back to English", () => {
  const requiredKeys = [
    "settingsTitle",
    "tabLanguage",
    "tabAppearance",
    "tabAccount",
    "tabPrivacy",
    "tabHelp",
    "pickup",
    "dropoff",
    "startTrip",
    "endTrip",
    "markSeen",
    "skipPickup",
    "saveAvailability",
    "pickedUp",
    "droppedOff"
  ];
  for (const lang of ["en", "hi", "gu"]) {
    assert.ok(translations[lang], `Missing locale ${lang}`);
    for (const key of requiredKeys) {
      assert.ok(translations[lang][key], `Missing key ${key} in ${lang}`);
    }
  }
  assert.equal(translate("unknown", "settingsTitle"), "Settings");
  assert.equal(translate("hi", "nonexistent_key"), "nonexistent_key");
  assert.equal(translate("hi", "newBadge", { count: 3 }), "3 नया");
  assert.equal(translate("gu", "newBadge", { count: 2 }), "2 નવું");
  assert.equal(getIntlLocale("hi"), "hi-IN");
  assert.equal(getIntlLocale("gu"), "gu-IN");
  assert.equal(getIntlLocale("unknown"), "en-IN");
});

test("preference storage keys are isolated per signed-in account", () => {
  assert.notEqual(prefsStorageKey("parent-1"), prefsStorageKey("driver-1"));
  assert.equal(prefsStorageKey("parent-1"), "vansaathi-prefs:parent-1");
});

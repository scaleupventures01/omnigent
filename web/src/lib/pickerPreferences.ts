// The model and effort last picked inside a chat, remembered for the browser.
//
// One reader for both users of it: the chat store, which hands the pick to a
// session created elsewhere, and the new-session form, which starts on it when
// the form has no saved pick of its own.

export const PICKER_PREF_EFFORT_KEY = "omnigent.picker.effort";
export const PICKER_PREF_MODEL_KEY = "omnigent.picker.model";

export function loadPickerPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function savePickerPref(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Ignore: running without storage just means prefs don't survive reload.
  }
}

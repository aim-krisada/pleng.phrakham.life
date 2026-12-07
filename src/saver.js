// โหมดประหยัด (Supabase free-plan quota — พี่เอม 7 ธ.ค. 2569: a spare switch, off until needed).
//
// Every day already: a reader's song list AND each song page come from catalog.json on GitHub Pages (not
// counted in the Supabase quota) plus one small "what changed since the file" question.
// ON = not even that question: readers who are not signed in never ask Supabase at all. The build also re-uses the live
// catalog.json instead of reading the whole book from Supabase again. The team still signs in, edits
// and saves as usual, but readers see those edits only after the switch goes back OFF.
//
// When: the Supabase Usage page shows Egress near 4.5 GB for the cycle (the free limit is 5 GB, and
// the page lags up to a day). How: set SAVER = true, merge, deploy. Back OFF after the cycle resets
// (the 5th of each month). tools/build-catalog.mjs reads this line by text, so keep its shape.
export const SAVER = false

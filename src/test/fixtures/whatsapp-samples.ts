/* Sample WhatsApp export lines (feature 9). Names and messages are made up. */

/** Day first, 24-hour clock (India, UK, most of Europe). 25/12 can only be 25 December. */
export const DMY_24H = `12/03/24, 21:41 - Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.
12/03/24, 21:41 - Asha: Did you book the tickets?
12/03/24, 21:43 - Rahul: Yes, for the 25th.
The train leaves at 6:15 from platform 4.
Don't be late.
25/12/24, 06:02 - Asha: <Media omitted>
25/12/24, 06:05 - Asha: On my way
25/12/24, 23:59 - Rahul: Reached. Flat number is 42B: second floor.`;

/** Month first, 12-hour clock (US). 12/25 can only be December 25. */
export const MDY_12H = `3/12/24, 9:41 PM - Asha: Did you book the tickets?
3/12/24, 9:43 PM - Rahul: Yes, for the 25th.
The train leaves at 6:15 from platform 4.
12/25/24, 6:02 AM - Asha: <Media omitted>
12/25/24, 12:05 AM - Asha: Happy holidays
12/25/24, 12:30 PM - Rahul: Lunch at noon thirty`;

/** Bracketed style with seconds and a four-digit year (iPhone exports), 12-hour with a narrow space. */
export const BRACKETED = `[12/03/2024, 9:41:07\u202fPM] Asha: Did you book the tickets?
[12/03/2024, 9:43:55\u202fPM] Rahul: Yes
\u200e[13/03/2024, 10:00:00\u202fAM] Asha: \u200eimage omitted
[13/03/2024, 10:01:30\u202fAM] Asha: See you at 5`;

/** Every number is 12 or less, so only the order of the messages can tell day from month. */
export const AMBIGUOUS_DMY = `01/02/24, 10:00 - Asha: first of February
05/02/24, 10:00 - Asha: fifth of February
03/03/24, 10:00 - Rahul: third of March`;

export const AMBIGUOUS_MDY = `1/5/24, 10:00 AM - Asha: January fifth
2/3/24, 10:00 AM - Asha: February third
3/1/24, 10:00 AM - Rahul: March first`;

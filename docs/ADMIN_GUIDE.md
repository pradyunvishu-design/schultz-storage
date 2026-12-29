# Owner dashboard guide

A plain-language guide to running Schultz Storage from `/admin`. The dashboard is for the owner only — visitors cannot create accounts.

## Signing in

1. Go to `/admin/login`.
2. Enter your **username** and **password** (chosen once during setup).
3. Open your authenticator app and enter the current 6-digit code.

Your sign-in has two steps on purpose: a stolen password alone cannot open the dashboard. After you enter your password you have **15 minutes** to finish the authenticator step; if it times out, start again from the login page. Once signed in, you are automatically signed out after **30 minutes of inactivity** or **8 hours total**, whichever comes first. When less than two minutes remain, a banner offers **Stay signed in** (a quick check extends the idle window, up to the 8-hour limit).

Two-step verification is **on** after setup. You can turn it off (and back on) at any time with the **Two-step verification** switch in **Settings → Account security** — while it is off, step 3 is skipped and your username and password alone open the dashboard.

### Turning two-step verification on or off

The **Two-step verification** switch lives in **Settings → Account security** and shows **On** or **Off**.

- **Turn off**: flip the switch and confirm. Your authenticator app, any half-finished setup, and all 10 recovery codes are removed from this account, and signing in needs only your username and password. Recovery-code controls are hidden while it is off.
- **Turn on**: flip the switch, confirm your **current password**, scan the QR code (or type the setup key) in an authenticator app, and enter the 6-digit code it shows. Two-step verification switches on immediately and you are shown **10 new recovery codes** — save them before closing the dialog. The next sign-in asks for an authenticator code.
- Closing the QR step cancels the pending setup, so no stray authenticator is left on the account.

### If you lose your authenticator

On the two-step screen, choose **Use a recovery code** and enter one of the 10 codes you saved at setup. That code works once, **removes your old authenticator**, and walks you through enrolling a new one and saving a fresh set of 10 recovery codes. Two-step verification stays on throughout, so you cannot skip the new enrollment. You can also regenerate codes any time in **Settings → Account security** (this invalidates the old set). If you have neither your authenticator nor a recovery code, see [docs/SETUP.md](docs/SETUP.md#10-troubleshooting) and [docs/SECURITY.md](docs/SECURITY.md#incident-checklist).

### Password reset

**Forgot password?** on the login page sends a one-time reset link to the owner email (email delivery requires Resend to be configured; see [docs/SETUP.md](docs/SETUP.md#6-email-for-password-resets-optional)). For privacy, the page shows the same message whether or not the email matches an account. Resetting your password **signs out every device**, and you will still need your authenticator app to sign in again.

---

## The six sections

The sidebar has exactly six sections. The **bell** in the top right shows unread alerts (new requests, waitlist sign-ups, low availability, upcoming move-ins, payments) and links straight to the relevant item; **Sign out** is next to it.

### 1. Dashboard

Your daily starting point: total units and how many are available, reserved, occupied, or in maintenance; pending and waitlisted requests; active rentals; occupancy percentage; verified revenue this month; expected monthly rent; **low availability alerts** for unit types running short; recent reservations; upcoming move-ins; and recent activity/audit history. Expired holds and daily alerts are processed when the dashboard loads. Use the quick actions to jump to adding units or reviewing requests.

### 2. Storage Units

Your physical inventory. Start here on a fresh install — the database begins with **zero units and zero prices**, only the 4 categories and 8 display unit types from the public website.

- **Add a unit**: choose its category and type, give it a unique unit number (e.g. `C-14`), optionally set exact size, dimensions, monthly price, and notes. New units start as *Available* or *Maintenance*.
- **Edit** a unit's number, type, size, price, or notes. You cannot change the type of a reserved or occupied unit until you cancel the reservation or end the rental.
- **Mark Available / Maintenance**: take a unit offline for repairs or put it back on the market.
- **Archive** a unit to retire it without losing history; archived units are hidden from normal lists and from the public site. **Delete** is only allowed if the unit has *no* reservation or rental history — otherwise archive it.
- **CSV import / export**: export your unit list for a spreadsheet backup, or import up to 1,000 rows at a time (each row maps a unique unit number to a category and display type, with optional size, dimensions, monthly price, status, and notes). Duplicate unit numbers in the file or numbers matching existing units stop the whole import with a clear message — nothing is partially imported.
- **Reserved** and **Occupied** statuses are set automatically by reservations and rentals, not by hand. To free one up, cancel the reservation or end the rental.

### 3. Reservations

Every public website request, waitlist entry, and manually created request lands here with a reference like `R-1A2B3C4D`. Tabs filter by **All, Pending, Confirmed, Waitlisted, Completed, Canceled**, and search matches reference, name, email, phone, size, or message. Notification links open the matching reservation directly.

Typical path from request to tenant:

1. **Pending** — review customer contact details, requested size/type, preferred move-in date, and message. You can edit notes/request details or create a new reservation for a phone/walk-in customer.
2. **Approve & assign a unit** — pick an available unit and optionally override the hold length (default from Settings, 1–30 days). The unit becomes *Reserved*, the reservation becomes *Confirmed*, and a hold expiration is set. If the hold expires before move-in, the reservation is automatically canceled and the unit becomes available again.
3. **Change unit** — move a confirmed reservation to another available unit; the previous unit is released.
4. **Convert to rental** — when the customer moves in, set the move-in date and agreed monthly rent (defaults to the unit's price). The reservation becomes *Completed*, the unit becomes *Occupied*, and an active rental is created.
5. **End the rental** — from **Customers → Rentals**, set the move-out date and choose whether the unit returns to *Available* or goes to *Maintenance*.
6. **Cancel** at any earlier point — releases the reserved unit and records the reason. Completed reservations cannot be canceled; end the active rental instead.

Waitlisted requests come from the public waitlist when a size is sold out (if waitlists are enabled in Settings). Approving one converts its waitlist entry and proceeds like any other reservation. You can also **CSV export** reservations.

### 4. Customers

One record per person or business, matched by email or phone so repeat inquiries stay together.

- View a customer's reservations, active/past rentals, and **verified payments** / lifetime total.
- Add or edit contact details and notes; archive or restore a customer. A customer with an active rental or open reservation must be resolved before archiving, and a customer with any history cannot be permanently deleted (archive instead).
- **Record a payment** against a rental: amount, date paid, method (cash, check, card, ACH, other), and optional reference. The payment is marked **verified** immediately and counts toward actual revenue.
- **Void a payment** if it was entered by mistake — it stays in the history but is excluded from verified revenue.
- **End a rental** here as well (move-out date, unit returns to Available or Maintenance).

### 5. Analytics

Choose **7, 30, or 90 days**. Two clearly separated views:

- **Business Performance** — unit availability and occupancy, reservation trends, most-requested sizes, and revenue. **Verified revenue** is the sum of payments you actually recorded and verified; **expected monthly rent** is the sum of active rental rates. These are deliberately shown separately: expected rent is not money received. When no units or no verified payments exist, the page says so plainly instead of showing made-up numbers.
- **Website Performance** — first-party, cookieless analytics from public page views and listing views: unique visitors (daily rotating salted hash, no raw IP stored), page views, popular listings, website-originated requests, and confirmation rate. Visitors who send Global Privacy Control or Do Not Track signals are not counted.

### 6. Settings

- **Business info**: name, street, city/state/ZIP line, phone, email, hours — shown on the public site's catalog response.
- **Announcement**: optional banner text with an active toggle and optional start/end times.
- **Policies**: reservation **hold days** (1–30), **low availability threshold** (alert when a type has that many or fewer available units), **public pricing** toggle, and **waitlist** toggle. Turning off public pricing shows "Call for pricing" on the website; turning off the waitlist sends sold-out requests as general inquiries instead.
- **Default pricing per type**: set a default monthly price for each of the 8 display unit types; leave a price **blank** for "Call for pricing". Individual unit prices override the default for availability display.
- **Notification preferences**: new reservations, waitlist requests, low availability, and move-in reminders.
- **Account security**: the **Two-step verification** on/off switch (see [Turning two-step verification on or off](#turning-two-step-verification-on-or-off)), change password (signs out all devices), regenerate your 10 recovery codes (shown once, only while two-step verification is on), and **sign out all devices**. Your username is chosen once during setup; there is no in-app username change afterward.

---

## Adding your inventory (first-time workflow)

1. Open **Storage Units** and note the 8 display types (4 Commercial Warehouse sizes, 2 Enclosed Boat & RV sizes, 1 Self Storage Vault, 1 Open Parking).
2. Either **Add unit** one by one or prepare a CSV and use **Import**. Each imported row needs a unique unit number, a category, and one of the 8 display types, with optional exact size, width/depth, monthly price, status, and notes; use an **Export CSV** file as the reference for field names and formats (prices are entered in dollars and stored as integer cents).
3. Set default prices per type in **Settings** if you want a "from" price to show before units are entered, or leave them blank for "Call for pricing".
4. Check the public website: available counts, status badges ("Available", "Limited", "Waitlist", "Call"), and prices reflect your real inventory.

Never invent units or prices in the dashboard — every row should correspond to a real, physical space.

---

## Mobile tips

- The sidebar collapses behind the menu button; tap it to switch sections.
- You can review requests, approve/convert reservations, record payments, and change settings from a phone.
- For large CSV imports or building a full inventory, a desktop browser with a keyboard is easier.
- Keep your authenticator accessible on your phone, and store recovery codes in a password manager (not just in the same phone's notes).

---

## Common questions

**Why does the website say "Call for pricing"?** No price is set for that unit type (blank = Call for pricing), public pricing is turned off in Settings, or no units have been entered yet.

**Why can't I mark a unit Available?** It is *Reserved* or *Occupied*. Cancel the reservation or end the rental first; those statuses are driven by reservations and rentals.

**Why did a confirmed reservation disappear?** Its hold expired (default 3 days, configurable in Settings) and the automatic maintenance job canceled it and released the unit. Check Notifications and the Canceled tab.

**Why doesn't my new unit show up on the website instantly?** Availability is pushed through Supabase Realtime when available, with a 60-second polling fallback. Refresh after a minute if Realtime is unavailable.

**Why is "Verified revenue" lower than "Expected monthly rent"?** They measure different things: verified revenue counts payments you have recorded; expected monthly rent is the monthly rate on active rentals. Record payments as they arrive, and void any mistakes.

**Why was I signed out while away from the keyboard?** Idle sessions end after 30 minutes of inactivity (and all sessions after 8 hours). Sign in again; if two-step verification is on, you will also need your authenticator code.

**What happens when I turn off two-step verification?** Signing in goes back to username + password only, and both the authenticator app and all 10 recovery codes are removed. Turning it back on later enrolls a fresh authenticator and gives you 10 new recovery codes (the old ones never come back). Sessions that were already signed in stay signed in until they end or you use **Sign out all devices**.

**Can staff have their own logins?** No — this implementation provisions a single owner account. Do not share your username, password, or authenticator; see [docs/SECURITY.md](docs/SECURITY.md#secrets-handling) for safe practices.

---

## Security habits

- Use a unique, strong password (12–128 characters, at least 3 character classes) stored in a password manager.
- Store your 10 recovery codes offline or in a password manager, not in email or chat.
- Sign out when using a shared or public computer, and use **Sign out all devices** if you ever suspect unauthorized access.
- Check the notification bell and Dashboard activity regularly for changes you did not make.
- Keep your browser and authenticator app updated, and protect your phone with a passcode.
- Never put Supabase keys or your session cookie in emails, screenshots, or support messages.

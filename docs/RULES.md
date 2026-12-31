# The rules the race desk applies

This page says, in plain words, what ISORA Race Desk does with entries, classes, ratings, fees, crew lists and declarations: what happens, when, who can change it, and where the rule lives in the code. It is written from the code as it stood at version 0.28.0. Where the page and the code disagree, the code is what runs, and one of them needs correcting.

Three kinds of rule are kept apart:

- **ISORA** marks a rule that ISORA asked for. ISORA's Notice of Race and Sailing Instructions are the authority; where they differ from this page, they win and the race desk needs changing.
- **Race Desk** marks a choice made while building the system, which the committee can change.
- **Open** marks something not yet decided. They are collected at the end.

The examples use an invented boat, *Kittiwake* (IRL 1234), owned by Alex Example.

## Who is who

| Word | Meaning |
| --- | --- |
| Owner | The person whose account manages a boat's entries: registers the boat, enters races, pays, chooses the certificate and names the crew. The code and the saved data call this person the "skipper". |
| Crew | Anyone else aboard. Each has an account of their own and keeps their own details. |
| Person In Charge | The one person responsible for the boat in one race. The owner, unless the owner names someone else on that race's crew list. |
| Crew manager | One person from a boat's crew whom the owner has asked to look after its entries. This is a person, not ISORA's Crew Manager app. |
| Race office | People with the "Work in the race office" permission. They see everything and can override most things. |

## Seasons, races and deadlines

- A season is a draft (hidden), published (the schedule shows, entries not yet open), open (taking entries) or closed. A race shows on the public pages only once it is published and its season is not a draft.
- Each season sets how long before the start three deadlines fall. A race can have its own. *Race Desk; ISORA currently uses 7 days for entry and rating.*

| Deadline | Default | What it does |
| --- | --- | --- |
| Entry | 168 hours (7 days) before the start | Entries sent later always wait for the race office |
| Rating and certificate | 168 hours before the start | The rating for the race is fixed from the published list at this moment |
| Start declaration | No cut-off | The start declaration can be signed until the race office closes the race, unless a cut-off is set |
| Crew list | 12:00 on the Thursday before the race | After this a list is shown as late. It can still be changed until the start |

- Changing a season's default moves every coming race that still used the old default. A race with its own deadline, or whose ratings are already fixed, stays as it is.
- Moving to a new default would sometimes open again a deadline that has passed. The season then cannot be saved until the race office has chosen, for each such deadline of each race, to keep it closed or to open it again. If the new time has passed as well, the deadline stays as it was. The season and its races are saved together.
- When the race office moves a race to another day or time, each of its deadlines moves by as much, also one set by hand: five days before stays five days before. The gap is counted on the clock face, so 09:00 stays 09:00 when the clocks change in between. The race office sees the old and new times before saving and can type others. *Peter's decision, December 2026.*
- Crew lists can be due a set time before the start, like the other deadlines, or at a time on a weekday before the race, as in the table. A race without a crew list deadline of its own follows the season's rule, also when it is moved or the rule is changed. There is no time after the start to choose, because owners cannot change a crew list from the start on.
- A deadline that has passed already opens again only if the race office says so. When moving it would do that, the race cannot be saved until the race office has chosen, for each such deadline, to keep it closed or to open it again. If the new time has passed as well, the deadline stays as it was. Crew lists are the exception: their deadline closes nothing, so it simply moves.
- The guides ask people to do some things sooner than the race desk insists on: sign the start declaration before the start, and declare the finish or retirement within an hour. The race desk still takes both later. *Peter's decision, December 2026.*
- Opening the rating deadline again lets owners change their certificate, and ratings from the lists are looked up again after the new deadline. A rating set by the race office stays.
- Start declarations the race office has closed with the tick stay closed until the tick is taken away.
- A race with no start time counts as starting at 00:00 where being too late would do harm (declaring a finish), at 23:59 where being too early would (changing the crew list), and at 09:00 for working out its deadlines.
- A race that boats have entered, or that has results, cannot be deleted, because its fees and crew lists would go out of sight with it. Entries that still wait under Submissions count too. The race office sets its status to Cancelled instead. *Race Desk.* Code: `refuseIfRaceUsed` in `host/inc/guard.php`.
- Code: `deadlines`, `deadlineMoves` and `seasonMoves` in `app/admin-season.js`; `crewLead` beside them; `Rules.crewBy`, `Rules.declOpen` in `app/lib.js`.

## Entering

1. The owner registers, fills in their details and adds a boat. The club is chosen from the race office's list, or typed after choosing "Not listed".
2. The owner picks the races and how to pay, and sends the entry. From that moment the fee is due (see Fees).
3. The entry waits under Submissions in the race office until it is accepted or declined. Until then the public entry list shows the boat as "Not yet accepted", see below.

Two owners can have the same name. Each account has a record of its own in the race office. *Race Desk.* Code: `recordOwner` in `host/inc/decide.php`.

**Accepting by itself.** A season can accept entries automatically: as soon as they are sent, or once nothing is owed. The server does this with no race office page open. It never accepts by itself:

- an entry sent or completed after the entry deadline, or after the start if the race has no entry deadline;
- an entry for a cancelled or unpublished race, or in a season that is not open;
- the first entry of a boat with no name, sail number or class;
- an entry the race office has declined;
- the first entry of a boat whose sail number, or whose owner's name, is already on file but not linked to this account (ignoring case, accents and punctuation). Anyone can register, so a person must confirm such a match.

**Boats that are not accepted yet** are on the public entry lists, to encourage others to enter. Only the boat's name, sail number, design, club and class are shown, because nobody has checked them: not the owner's name, a rating or a photo. A declined entry is never shown, nor one still waiting once the race has started. They are not in the counts on the schedule, the data feed, the Pwllheli feed or any list the race office makes. The race office can turn this off in the season's dialog, under "Entry lists". A website that shows them should have people confirm their email address before their account works (see joomla/INSTALL.md), because anyone who can register can put a boat's name on the page. *Peter agreed to this on a tester's suggestion, December 2026. The ISORA committee has not been asked.* Code: `unacceptedItems` in `host/inc/publish.php`.

Two things always wait for the race office, even when a season accepts by itself: an entry the race office deletes, which comes back under Submissions, and a change to a boat's details. The entry lists, safety list, YB fleet sheet, Pwllheli feed and rating look-up all use the race office's record of a boat, so a change shows there once it is accepted. The owner's page says while a change waits, and also when the race office's record has a different name or sail number, because a correction by the race office does not change the owner's own copy. Code: `fileNote` in `app/public.js`.

A boat or entry that an owner sent is accepted once. When two people in the race office accept the same one at the same moment, the first one counts. The other is told, nothing of theirs is saved, and their page shows what is left. The same happens when the owner changes something after the page was drawn, so nobody decides about something they have not seen. *Race Desk.* Code: `waitingItem` in `host/inc/decide.php`, `refuseSecondCopy` in `host/inc/guard.php`.

Two people in the race office can have the same season, race, boat, owner or entry open. If they change different things, both changes are kept. If both change the same thing, the first save counts: the second is refused, and the message says what the other person changed. Nothing is saved for a record that somebody else has deleted meanwhile, or added at the same moment with the same race code. *Race Desk.* Code: `host/inc/merge.php`.

Every change to a season, race, boat, owner, entry or crew list changes the public pages, and what the owners concerned are told, in the same save. Code: `host/inc/publish.php` and `host/inc/answers.php`.

**Accepting by hand** allows more than accepting by itself: a late entry, a boat on file with the same sail number that no account is linked to yet, and an owner on file with the same name but no account. The boat and the owner on file are then linked to the account and get what the owner sent. Submissions says so beside a boat, an entry or an entry type that matches a boat on file. **Declining** links nothing: the boat and the owner get records of their own, and later entries of that boat wait for the race office as long as the other boat has no account. Code: `host/inc/decide.php`.

An entry the race office has dealt with is accepted, declined or withdrawn. The race office can also set one back to "Awaiting review" by hand. *Race Desk.* Code: `host/inc/accept.php`.

**The owner gets an email** after sending an entry: one for everything sent in one go, with each race, its deadlines and whether the entry is accepted or waiting, and the season's fee so far. Also when the crew manager entered the boat; then it says who did. No email follows when a waiting entry is accepted later. The race office can list up to ten addresses that get a copy of each, for volunteers who follow the entries. The email holds no phone numbers, addresses or shore contacts. *Peter asked for the confirmation and the copies, December 2026.* Code: `host/inc/entrymail.php`, `host/entrymail.js`.

**Which races can be entered.** Published ones that are not cancelled, in a season that is open. The server refuses any other. An entry sent after the deadline, from a page that was still open, is kept for the race office to decide. *Race Desk.* Code: `refuseHiddenRaces` in `host/inc/sent.php`.

**An owner cannot withdraw.** The owner says the boat is not starting instead (see Starting and finishing). The server ignores a withdrawal sent from an owner's page. Only the race office can mark an entry withdrawn, for an entry made by mistake. *Peter's decision, December 2026.* Code: `App::stamp` in `host/inc/app.php`.

**Taking a boat out of the account.** An owner can do this in the dialog "Edit boat":

- **Remove** a boat that was never entered. Its details, photo, crew and crew manager go, and so does the race office's record of the boat. Any entry keeps a boat from being removed: one that still waits under Submissions or was declined, one the race office added, one from old results. So does a payment.
- **Hide** a boat that was entered. It and its races go from My entries, it cannot be entered in more races, and its crew manager no longer sees it. Its entries, results, signed declarations and payments stay, and so does a fee that is due. The race office sees everything as before. A boat with a race that has not started cannot be hidden, unless the race is cancelled, the boat is not starting, or the race office declined the entry or took it out.
- The owner can show a hidden boat again at any time.

*Peter agreed to removing and hiding, December 2026. What stops a boat from being hidden is a Race Desk choice.* Code: `host/inc/boats.php`, `host/boats.js`.

**When a boat is sold.** Its entries, results and block entry stay with the owner who made them. The new owner adds the boat to their own account and starts afresh: they pay their own fees, also in the same season, and see nothing of the old owner's account. Nothing passes to the old owner's next boat either.

- The race office then has two boats with the same sail number, one for each account. It has to accept the new owner's first entry, because the sail number is on file already. Submissions names the other account's boat and asks whether it has been sold.
- An old owner with races ahead says the boat is not starting in them, and can then hide it. Those entries still count in the fee.
- Scoring is done in Sailwave, so the scorer keeps the two owners there as two competitors in a series. The race desk does not check this.

*Peter's decision, December 2026: the series entry and results stay with the owner. That nothing passes to the next boat follows from it.* Code: `Admin.sameSail` in `app/admin.js`, `sameSailNote` in `app/admin-inbox.js`.

A race page tells a signed-in owner "Already entered" and the schedule ticks the races they are in.

## Classes

**Entry class.** A boat is entered as IRC, IRC Non-Spinnaker or YTC. This decides which rating list applies and, for Non-Spinnaker, which of the two ratings on the IRC certificate is used. "IRC 2-Handed" was a choice until 0.11.1. A boat or entry saved with it keeps it and is treated as double-handed.

**IRC Class 0, 1 and 2.** *ISORA: three IRC classes split by rating.* The race desk works the class out; nobody chooses it.

- Each season has two numbers: Class 0 starts at the first (1.070 unless changed), Class 1 at the second (1.010 unless changed), and Class 2 is everything below.
- The class comes from the rating used for that race. Until the rating deadline that is today's rating on the list, so the class is provisional and can move.
- A YTC boat has no IRC class. A boat with no rating yet shows "class not known yet".
- Example: *Kittiwake* rates 1.012, so she is in IRC Class 1. If the season's second number were raised to 1.020 she would be in Class 2 in every race of that season.
- The race office changes the numbers by editing the season. There are no separate numbers for a single race. *Peter's decision, December 2026: wait until a race needs them.*
- Code: `Rules.ircClass` in `app/lib.js` and `ircClass` in `host/inc/ratings.php` hold the same rule and must change together.

**Double-handed.** A tick on the crew list, for one boat in one race. With it ticked the list holds two people at most, counting the owner if they sail. The server refuses a longer list; it never drops anyone. It does not change the IRC class or the rating. The race office can set or clear it. Code: `putList` in `host/inc/crew.php`.

The class and the double-handed tick appear on the public entry list, in the race office, in "Copy entry list", "Export finish times", the YB fleet sheet (groups IRC Class 0, 1, 2 and IRC 2-Handed) and the entries feed. The Sailwave competitor list carries the IRC class but not the double-handed tick.

## Ratings and certificates

*Peter's decision, December 2026: ratings come from the published lists, as his earlier race office plugin did.*

- The server reads the published IRC list and the YTC list. A boat matches a list row only when the boat name and the sail number both agree. If no row has the whole sail number, the same digits are enough, so "1234" on the list matches IRL 1234, and so does GBR 1234 when the name is the same. If the whole sail number is on the list but belongs to a boat of another name, the digits are not enough, and the race office has to look. One match is used; no match, a near match or several matches are never guessed, and are shown to the race office with the reason.
- An IRC boat may hold a primary and a secondary certificate. The owner says which one applies to each race, any time up to the rating deadline. The last choice before the deadline counts, whether the owner or their crew manager made it. If nobody says anything, the primary applies: from the deadline on the owner and the race office see "Primary, by default" and it counts as done (Peter's decision, December 2026). The records and the entries feed still show that the owner chose nothing.
- Just after a race's rating deadline, the first copy of the list read at or after the deadline fixes the rating for every entry in that race. A certificate issued on the day of the deadline still counts; one issued on a later day does not.
- The race office can record a certificate choice for a boat before the deadline, and can set the rating for one entry. Setting a rating needs a reason. The override is kept with the entry's history.
- What an owner types as their rating is for information only.
- If the race office corrects a boat's name, sail number or class after the deadline, or moves the deadline, the rating is looked up again. Once the race has been sailed, a rating that was found is final. A rating set by the race office always stays.
- A certificate issued too late does not count, but the one it replaced still does if the last copy of the list from before the deadline has it.
- A look-up needs something to set it off: any page that is open, Joomla's scheduled task, a request for the entries feed, downloading the YB fleet sheet, or the race office pressing "Read the lists now".
- Code: `host/inc/ratings.php`; `Rules.ratingState` and `Rules.certState` in `app/lib.js`.

## Fees

*Peter's decisions, December 2026.*

- The fee is due once the entry is sent. There are no refunds: it stays due if the boat does not start, and if ISORA cancels the race.
- An owner pays in one of three ways for a boat and season: per race (coastal or offshore fee, or a race's own fee), a block entry for the whole season, or a sponsor entry.
- Paying per race never costs more than the block entry. The total is counted over the whole season, all races included.
- Example with fees of 75 (coastal), 150 (offshore) and 650 (block): four offshore races cost 600; a fifth brings the total to 650, not 750, and every further race that season adds nothing.
- What an owner has paid counts for the races in the order they were entered. So on My entries a race that was paid for still says Paid when the boat enters another one, which shows its own fee. A block or sponsor entry, or a boat that has reached the block price, shows what is left for the season. *Race Desk.* Code: `Rules.raceOwes`.
- Only entries that wait under Submissions or are accepted count, on the owner's page and on the race office's Fees page alike. An entry the race office declined or withdrew is not charged, and a boat with no other entry in the season then owes nothing, also with a block or sponsor entry. *Peter's decision, December 2026.*
- When an owner asks for another way of paying, both pages show its price at once, also while the change waits under Submissions.
- Payment is by PayPal when its keys are set, or as the season's "how to pay" note says. The race office records other payments by hand. A payment on file cannot be changed or removed; a mistake is put right with a minus figure. Two people can record payments for one boat at the same time, and both stay. Recording a payment leaves the way the boat pays as it is, also when a colleague has just changed that. An unpaid entry still reaches the race office, unless the season accepts only paid entries automatically.
- Owners pay on PayPal's own page and come back. PayPal also tells the website about payments itself (its webhooks), so one is collected even if the owner never comes back, and held payments and refunds update without anybody asking. The race office switches this on once on the Fees page, for the test keys and again for the live ones. *Peter's decision, December 2026.*
- Fees are collected through PayPal once, also when an owner has two payment pages open for them. While PayPal has not said how one payment ended, no other is collected for that boat and season.
- A season's currency cannot be changed once anybody has paid. *Race Desk.*
- Code: `Rules.feeDue` in `app/lib.js` (what the page shows) and `feesOf` in `host/inc/pay.php` (what is charged). They must agree. What the race office's saves may not do is in `host/inc/guard.php`.

## Crew lists

- People sign in with their email address and password, and are not asked for a username. A username from an account made earlier goes on working.
- The owner invites crew by email or link. A person joins a boat's crew by accepting with their own account. That also clears any other invitation to that boat for their email address. One person can email 40 invitations a day, or 15 in the first week of their account, and everybody together 200. After that the owner gets the link to send themselves. *Race Desk.* Code: `limitInviteMail` in `host/inc/crew.php`.
- An invitation can be declined from its link without an account, or on My entries. The link then stops working, the boat's crew and the crew list form say "Declined", and the owner and crew manager get an email. The owner can make a new link. *Race Desk.* Code: `crewDecline` in `host/inc/crew.php`.
- Somebody who presses to join before signing in has said yes, so they are in the crew as soon as they come back signed in, within two hours and in the same browser. Otherwise My entries asks once more. Code: `Host.start` in `host/crew-member.js`.
- For each race the owner, or their crew manager, ticks who is sailing and confirms the list. A person whose details are incomplete (name, mobile, a shore contact, and their age group, with a date of birth for anyone under 25) is flagged "Details missing" to the owner and the race office. The list can still be confirmed.
- Exactly one person on the list is the Person In Charge.
- The list can be changed until the start and every change is logged. From the start only the race office can change it.
- A list can be saved as a draft first. The race office, the safety list and the public entry list do not see it, and it gives the Person In Charge no rights. The crew see it only if they are emailed about it, and can then say that they are not sailing. A list confirmed before counts until the draft is confirmed. *Peter's decision, December 2026.* Code: `host/inc/crewdraft.php`.
- When a list is confirmed, the crew are emailed unless the owner takes that tick away: only those added or taken off, somebody who becomes the Person In Charge, and those who had been told of a draft. For a draft the tick is off to begin with. *Peter's decision, December 2026. That a new Person In Charge is emailed too was the developer's choice.*
- When a crew member says they are not sailing, or leaves the crew, they come off the lists for races that have not started. Those lists then have to be confirmed again and say who came off, and the owner and the crew manager get an email. Nobody is emailed when the owner or crew manager takes somebody out themselves. *Peter's decision, December 2026.* Code: `host/inc/crewmail.php`.
- A crew list form that was opened before the list or its draft changed cannot be saved: it would put back somebody who has dropped out since. The message says who is no longer sailing, and the form opened again shows the list as it is. This holds for the owner, the crew manager and the race office. *Race Desk.* Code: `refuseOldForm` in `host/inc/crew.php`.
- A season can switch crew lists off altogether. *Whether the race desk becomes ISORA's way of collecting crew details is for the committee. Open.*
- Code: `host/inc/crew.php`, and `host/crew.js` with the other `host/crew-*.js` files.

## Crew manager

*Peter's decision, December 2026.*

- An owner can name one crew manager for each boat: somebody who has joined its crew, with their own account. Naming another replaces the first. It lasts until the owner or the crew manager ends it, or that person leaves the crew or deletes their account.
- From their own account the crew manager can invite and remove crew, confirm crew lists and name the Person In Charge, choose the certificate until the rating deadline, say whether the boat will start, and **enter the boat in more races**.
- The fee for such an entry is the owner's and is due at once, as always. The crew manager is shown what it adds and has to tick that the owner knows. The entry says who made it, to the owner and to the race office.
- The owner keeps the boat's details, the way of paying, payments, and naming the crew manager. Signing the start declaration and declaring a finish are for the owner or the Person In Charge.
- The crew manager sees what the owner sees of the crew, and not the owner's contact details or payments.
- The server checks all this on every request. Code: `host/inc/manager.php`, `host/manager.js`.

## Person In Charge

*Peter's decision, December 2026.*

The Person In Charge named for a race can do four things for that boat in that race from their own account: say whether the boat will start, until the start; sign the start declaration, until start declarations close, so after the start too; and then declare the finish or report a retirement. Once the finish or retirement is declared they cannot send another: a correction is for the owner or the race office. They cannot change the entry, the payment, the certificate, the crew list or the boat. The server checks on every request that the person is in charge of that boat in that race. Code: `inCharge` and `dayDo` in `host/inc/raceday.php`.

## Declarations

- **Start declaration.** The owner or the Person In Charge reads the season's declaration text, ticks two statements and types their full name. The first says they agree to be bound by it. The second says they consent to ISORA holding their details, until the race office publishes a privacy notice; from then on it says they have read that notice, with a link to it (*Peter's decision, December 2026*). The text's version is kept with the signature, and the race desk keeps the text of every version, so changing the wording later does not change what was signed. It can be signed until the race office closes the race, or until a cut-off if one is set. *Peter chose to keep it open after the start for now. The wording and the time limit will follow the 2027 Notice of Race once it is published. Open.*
- **Finish declaration.** With the finish time the boat says whether it took any penalties and what they were, and whether it was given instructions by the Coastguard, a harbour authority or similar, including any use of the engine. *ISORA.*
- First, second and third have the gold, blue and bronze of ISORA's own results pages, overall and in each race of a series. The places in the races are worked out from the points in the table; a score with a code such as DNF or DSQ has no place. *Race Desk.* Code: `racePlaces` in `app/public.js`.
- Results from Sailwave are saved as drafts, all of a file or nothing, together with the boats that were not on file. Nobody else sees them until the race office publishes them. Results that somebody brought in again meanwhile are not published by a person who has not seen them. *Race Desk.* Code: `host/inc/results.php`.
- A missing declaration is only flagged to the race office. The race desk never removes a result by itself. *What a missing declaration costs is for ISORA to decide. Open.*
- Code: `host/inc/raceday.php`, `host/raceday.js`.

## Starting and finishing

- Before the start the boat says whether it is going to start. This can be changed until the start.
- A boat that is **not starting** has nothing left to do but the fee, for the owner, its crew manager, the Person In Charge and the race office alike: no rating, certificate, crew list or start declaration is asked for. If it changes its mind before the start, all of it comes back. The same goes for every boat in a cancelled race. Nothing at all can be said on race day for an entry the race office declined or withdrew. *Race Desk.*
- A boat that has a finish or a retirement did start, whatever was said before, on every page, list, file and feed. If the finish was a mistake and is cleared, what was said before counts again. "Not starting" cannot be recorded for a boat until its finish or retirement is cleared.
- **Not starting** also takes the boat off the YB fleet sheet, marks it "NOT STARTING" on the safety list, and exports it with the code DNS. The entry and the fee stay. The scorer still enters DNS in Sailwave.
- After the start the boat declares a finish time with its finish declaration, or reports a retirement. A time before the start is refused, and so is one more than five minutes in the future. The five minutes are for phones with a fast clock.
- The **safety list** has every boat that may be at sea, also one that is not starting and one whose entry still waits under Submissions. Each is marked, and those waiting come last. A waiting boat stays on the list until two weeks after the race when its owner's account is deleted, with the boat's details and the owner's name only. The YB fleet sheet leaves out entries under Submissions until they are accepted, and Race day says how many there are. *Race Desk.* Code: `host/inc/safety.php`.
- The race office can record any of these for a boat, and can clear a finish entered by mistake.
- The race office's **Overview** sums up the next race with the same totals as Race day, and any other race that starts within three days of it. A race leaves it once every boat has finished, retired or said it is not starting, and at the latest two days after its start; a boat that said nothing keeps it there. Cancelled races are left out. *Peter asked for the summary at the top, for both races of a weekend, and for a race to go once everyone has declared, December 2026.* Code: `Admin.racesNow` and `Admin.raceSummary` in `app/admin-day.js`.
- Under **To do**, the Overview names each race that has started and says how many boats have not signed the start declaration. Boats that are not starting and cancelled races are left out. The line goes once all have signed or start declarations close. Code: `Admin.unsignedTodo` in `app/admin-day.js`.
- The race office's page **Race day** shows every boat in one race, before, during and after it, also the entries still waiting to be accepted, with the same things to do as its owner sees. For a boat that is not starting, and in a cancelled race, only the fee counts as still to do. The columns are in the order things are done, which is the order of their deadlines. The finish declaration column is always there; before the start it counts as nothing to do. A missing finish declaration is only marked. *Peter asked for the list of things to do, for one page instead of two, for that column to be always shown, for the order, and for the names "start declaration" and "finish declaration" everywhere, December 2026.* Code: `app/admin-day.js`, with `host/raceday.js` for starts and finishes.
- A signed-in owner sees the race under way, or the next race, in a panel at the top with everything still to do for it.

## What is published and what stays private

- Public: schedule, results and entry lists. An entry list gives boat, sail number, design, class, club, owner's name, rating, certificate in use, entry status, whether the boat sails double-handed, whether the start declaration is signed, and the boat's photo if it has one. Until a race is chosen, the page lists every boat entered in the season once, with how many offshore, Welsh coastal and Irish coastal races it is in. Withdrawn entries are not counted. Code: `seasonBoats` in `app/public.js`.
- Race office only: every competitor's contact details, shore contacts, dates of birth and fees, the safety list for a race, and the organizers' guide.
- A boat's photo is open to anyone who has its address, and is kept without the notes a camera adds, such as the place. When it is replaced or taken off, the old one is deleted within about a day after the race office has accepted the change. *Race Desk.* Code: `host/inc/photo.php`.
- Shared more narrowly: an owner, and the crew manager if they named one, sees of the crew who joined the boat their names, whether their details are complete, and their PLB and AIS MOB device numbers, not their contact details. Two people in Crew Match see each other's mobile and email only after one asks and the other says yes.
- When an account is deleted, the person's own record goes: contact details, shore contact, date of birth and beacon numbers, also in the race office's copy. So do their crew places and Crew Match listings. Their boats' crew lists, which hold only names, and race day records stay with the race office until two weeks after the race and are then deleted (*Peter's decision, December 2026*); those of a cancelled race go at once. What stays: accepted entries with the boat (including its MMSI and EPIRB numbers), the owner's name, their certificate choices and the signed start declaration (who signed, when, and which wording; *Peter's decision, December 2026*), payments, names on other boats' past crew lists, and the name of a crew manager on the entries they made. Apart from those two weeks it takes effect at once, also during a race: the shore contact and mobile number are then gone. Code: `forgetPerson` in `host/inc/app.php`, `clearLeftRecords` in `host/inc/details.php`.
- The privacy notice, once the race office has published one, is a page anyone can read, linked from "Your details", the Register page and the start declaration. Until then no link is shown. Code: `host/privacy.js`.
- The entries feed for another race office's software needs a key and carries no contact or crew details. See `host/ENTRIES-FEED.md`.

## Confirming details once a year

ISORA is responsible for the personal details in the race desk. People keep them for the next year instead of typing them again, and confirm them once a year. Details are deleted only if somebody does not confirm. *Peter's decisions, December 2026: the yearly question, the dates, and both emails in November, around ISORA's annual general meeting. The committee has yet to agree to deleting, which is switched off until then. The other steps are Race Desk choices.*

- A year here runs from 1 November to 31 October and is named after the season in it. Details saved or confirmed since 1 November count.
- Owners and crew whose details are older are asked on the schedule and on **My entries**, from 1 November until they answer. One press confirms. If something required is missing, they have to complete it instead.
- What happens to people who do not confirm is set on the race office's page **Yearly check**:
  - **Ask on the website only.** The default: no emails, and nothing is deleted.
  - **Reminders.** Two emails as well, the first on 1 November and the second two weeks later. The race office can set another day for the first. If that day has passed when reminders are switched on, the first goes out within a day.
  - **Reminders, then delete.** The emails name the day, 31 October of the next year unless the race office sets another, and after it the details are deleted.
- Deleting always needs two emails that said so and could be sent, the second at least two weeks before. If the emails start late, the day moves back for that person. Nobody's details are deleted while they are on an entry or a crew list for a race that is still ahead or started in the last two weeks. If that holds past the day, they go two weeks after the race, without new emails.
- Deleted: contact details, shore contact, date of birth and beacon numbers, also in the race office's copy, where the name stays. Invitations to a crew that nobody accepted go too, two weeks after they ran out. Kept: the account, boats, entries, crew lists (they hold only names), signed start declarations, payments and results.
- When someone corrects or confirms their details, the race office's copy changes at once. The name on file there does not, because entries and results go by it.
- Owners whom the race office added itself have no account, so nobody can confirm their details. **Yearly check** says how many there are, for the race office to deal with.
- Code: `host/inc/details.php`, `host/details.js`.

## Not yet decided

- Whether deleting details that nobody confirmed is switched on, and how long everything else is kept (crew lists, race day records, signed declarations, payments).

- The final 2027 Notice of Race: the start declaration's wording, when it must be signed, and the penalty for a missing finish declaration.
- Whether the race desk becomes ISORA's way of collecting crew details.
- Crew Match's rules, PayPal's live keys, and which system takes 2027 entries.

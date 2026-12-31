<?php
declare(strict_types=1);

namespace Isora\RaceDesk;

/* Copyright (C) 2026 ISORA (Irish Sea Offshore Racing Association). GPL-2.0-or-later, see LICENSE. */
/* Made by tools/guides.py from guides/office/organizer.md. For the race office only. */
return <<<'RACEDESKGUIDE'
# ISORA Race Desk: guide for race organizers

The Race Desk runs an ISORA season in one place: the schedule, entries, ratings, crew lists, declarations, fees, race day and published results. It is part of the ISORA website, and people sign in with their website account.

## Who can do what

- **Anyone** (no sign-in needed): See the published schedule, entry lists and results.
- **Owner** (website account): Add boats, enter and pay for races, choose a certificate, confirm crew lists, sign start declarations, declare a finish or retirement.
- **Person In Charge** (website account): Sign the start declaration, say whether the boat will start, and declare a finish or retirement, for a race where the owner names them.
- **A crew manager** (website account): Invite and remove crew, confirm crew lists, choose the certificate, say whether the boat will start and enter more races, for a boat whose owner names them. The owner still pays.
- **Crew member** (website account): Find a boat, join its crew, keep their own contact details, say they are not sailing.
- **Race office** (website account with permission): Everything in this guide, from the **Race office** tab.

The app does not score races, which you still do in Sailwave. Its only emails are confirmations of entries to owners, crew invitations, messages to owners when crew drop out, messages to crew about the crew list, Crew Match messages and, if you switch them on, yearly reminders to check details. So you need to tell competitors about deadlines and decisions yourself.

The rules it applies to entries, classes, ratings, fees, crew lists and declarations are set out in one page, [The rules the race desk applies](https://github.com/mojito9047/isora-race-desk/blob/main/docs/RULES.md).

On a phone, press **Race office menu** to move between the pages. Lists show as blocks, with a **Sort by** box above them.

## The season in order

1. Set up the season, its fees, default deadlines and start declaration.
2. Add the races, check them, publish them and open the season for entry.
3. Accept boats and entries as they arrive, and follow up unpaid fees.
4. Chase what is outstanding before the rating deadline.
5. Before the start, check who is starting and the crew lists. Print the emergency sheets if you need them.
6. Export the entry list to Sailwave.
7. On race day, follow finishes and retirements, then score the race in Sailwave.
8. Chase missing start declarations, then close them.
9. Import the results from Sailwave, check them and publish them.

## Set up a season

1. Open **Race office**, then **Season and races**.
2. Press **New season**, or **Edit season** for one that exists. The 2027 season is already there as a draft.
3. Fill in the four entry fees and the Notice of Race link.
4. Set the default deadlines. Entries and ratings start at 7 days before the start. Start declarations stay open until you close them, unless you set a time. Crew lists are due at 12:00 on the Thursday before each race. Owners say whether they will start by the same time. To change this, set **Due** under Crew lists: at a set time before the start, on a weekday before the race, or Not collected here to stop collecting crew lists.
5. Check the two ratings under **IRC classes**. See “Set the IRC classes” below.
6. Check the wording of the start declaration. Changing it later marks a new version, and signed start declarations keep the version they were signed against. The old wording is kept too, and only the race office can see it.
7. Under Accept entries automatically, choose whether you accept each entry yourself, or the app accepts them once the fees are paid or as soon as they are sent. It starts as No.
8. Choose the status and press **Save**.

The season status decides what competitors see:

- **Draft:** Nothing.
- **Published:** The schedule, but they cannot enter.
- **Open for entry:** The schedule, and they can enter.
- **Closed:** The schedule, entry lists and results.

Keep one season open for entry at a time.

### Show boats before you accept them

The public entry lists show a boat that waits under **Submissions** as “Not yet accepted”. Only the boat’s name, sail number, design, club and class are shown. Entries you decline are not shown.

**To turn this off:** edit the season. Under **Entry lists**, untick **Show boats on the public entry lists before their entry is accepted**, then press **Save**.

### Set the IRC classes

Each boat’s IRC class for a race comes from the rating used for that race. You set where the classes start, once for the season:

- **Class 0: rating at or above:** 1.070 unless you change it.
- **Class 1: rating at or above:** 1.010 unless you change it. It has to be lower than the figure for Class 0.
- **Class 2:** every rating below Class 1.

Changing these figures changes every race in the season straight away, including past ones. You cannot set different figures for one race.

A boat’s class can change until the rating deadline, because its rating can. It also changes if you set the rating yourself. A boat with no rating yet says “class not known yet” on the race’s public entry list. YTC boats have no IRC class.

## Add and publish races

1. On **Season and races**, press **Copy races from another season** to start from last year. Races keep their weekday and arrive hidden, without last year’s race documents. For a single race, press **Add race**.
2. Open each race and check the date, first warning time, course, distance and points weighting. Use the same race code as in Sailwave, such as 06O1.
3. Leave the deadlines empty to use the season defaults, or type your own. All times are Irish and UK time.
4. Add any notes for competitors, and the race documents if you have them. See “Add the race documents” below.
5. Tick **Show this race to competitors**, or press **Publish all races** once they are all checked.

Always give a first warning time. Without one, the app treats the race as started at midnight and works out deadlines from 09:00.

**To change a race:** open it and edit the date or first warning time. Every deadline moves by the same amount, including one you set by hand, so five days before stays five days before. If the race has no crew list deadline of its own, crew lists follow the season’s rule, such as the Thursday before the new date.

1. Check the box under the date. It lists each deadline’s new and old time.
2. To use a different time, type it in the fields below.
3. If entries, ratings or start declarations have already closed and the move would open them again, choose for each one: keep it closed, or open it again until the new time. You cannot save the race until you have answered.
4. Set the status to Postponed or Cancelled where that applies, then save. The entry fee for a cancelled race is still due.

**To delete a race added by mistake:** open it and press **Delete**, twice. The button is only there while no boat has entered and the race has no results. Entries under **Submissions** count too. Otherwise set the status to Cancelled.

If you open ratings again, owners can change their certificate. Ratings from the published lists are looked up again after the new deadline, but ratings you set yourself stay. If **Start declarations closed** is ticked, it stays ticked. Untick it to open them again.

**To change a default deadline:** edit the season. Upcoming races still on the old default move with it. If that would open a deadline that has passed, you choose for each one whether to keep it closed or open it again. Races with their own deadline, or with ratings already set, stay as they are.

## Add the race documents

Each race can have its sailing instructions, the race officer’s risk assessment and a link to its race tracker.

1. On **Season and races**, open the race and go to **Race documents**.
2. Under **Sailing instructions** and **Risk assessment**, press **Choose a PDF**, or paste a link. A PDF can be up to about 10 MB. If you give both, the PDF is used.
3. For the tracker, paste the address of the race’s page on the tracking website under **Race tracker link**. It has to begin with https. The link shows on the race’s page and with its results.
4. Press **Save**.

Both then have a button on the race’s page. Until you add one, the page says “not published yet” in its place, up to the start of the race. Anyone can open them without signing in, so leave out anything private, such as personal phone numbers. You also have both buttons beside **YB fleet sheet**, on **Race day** and on **Entries** once you choose a race.

To take a PDF away, press **Remove the file**, then **Save**.

## Deal with submissions

New boats, changed boat details, new entries and changes of entry type wait for you under **Submissions**. The number beside it shows how many. Each entry also shows whether its fees are paid, and you can accept one that is not.

1. Read each one. For a boat already on file, the app lists what changed.
2. Press **Accept**, or press **Decline** and then press it again. Or press **Accept all** when everything looks right. Boat details can only be accepted.
3. To tell a competitor why, open the entry under **Entries** and fill in **Note to the competitor**. They see it on My entries.

**Accept all** saves everything together. If it fails, nothing has been accepted, so press it again.

If an owner has changed a boat or entry since you opened the page, or somebody else has just dealt with it, **Accept** and **Decline** do nothing. The page says so and shows what is left.

**To let volunteers know about new entries:** below the list, press **Send copies** and give their email addresses, one on each line. Each time a boat is entered, by its owner or crew manager, they get a copy of the owner’s confirmation. It gives the boat, the owner’s name, the races and the fee, but no contact details. Remove an address when that person no longer helps.

**If the season accepts entries automatically,** these still wait for you:

- Entries sent or paid after entries close
- Entries you have declined or deleted
- The first entry of a boat or owner you already have on file, because anyone can type a sail number
- Changed boat details
- Unpaid entries, if you chose to accept them once the fees are paid

Without PayPal, choosing “once the fees are paid” means you accept a boat’s first entry yourself, then record its payment under **Fees**.

Certificate choices and start declarations on accepted entries need no approval.

“After entries closed” beside an entry means it came in late.

### When a boat has been sold

A new boat can say **Same sail number as a boat in another account**, with that boat’s name and owner. Usually it has been sold. If you are not sure, ask both owners before you accept it.

- The series entry, results and any block entry stay with the owner who sold the boat. The new owner starts afresh and pays their own fees, even in the same season.
- Both boats are then under **Boats**, one for each owner. Leave both there.
- If the old owner still has races ahead, ask them to say the boat is not starting. The race office can also record it on **Race day**. The fee is still due.
- In Sailwave, keep the two owners as separate competitors, so that their series results do not run together.

## Add an entry yourself

1. Under **Entries**, press **Add entries**.
2. Choose the race, tick the boats and press **Add entries**. The boat must already be under **Boats**.
3. Open the new entry to record the certificate in use, or a start declaration signed on paper, by email or on an entry form.

**To take out an entry made by mistake,** set its status to Withdrawn or Declined. Delete is only for entries you added yourself. A competitor’s deleted entry comes back under **Submissions**. If a boat will not race, leave its entry in and record that it is not starting on **Race day**.

**If a boat was recorded twice,** which could happen before version 0.20.2 when two people accepted it at the same moment:

1. Under **Fees**, open both. If a payment is recorded on the one you will remove, record it on the other, then take it off with a minus figure.
2. Under **Entries**, open each entry of the one you will remove and press **Delete**, twice.
3. Under **Boats**, open that boat and press **Delete**, twice.

The app refuses to delete a boat until the payments recorded for it add up to nothing.

## See what each boat still has to do

**Overview** opens with the next race in short: how many boats are in it, how many have nothing left to do, and the same totals as **Race day**. If another race starts within three days of it, such as a Welsh and an Irish coastal race on the same weekend, both are there. A race goes once every boat has finished, retired or said it is not starting, or two days after its start. **To do** still lists missing finish declarations after that. Press **See the … with something to do** to go to those boats. Below are the things waiting for you and the next deadlines.

**Race day** shows every boat in one race, from the first entry to the last finish, including entries still waiting under **Submissions**.

1. Open **Race day** and choose the race. It starts on the next one. You can also get there by pressing the race’s name on **Overview**, or by pressing the number of entries under **Season and races**.
2. Look at the totals above the table, such as “2 of 4 Start declaration”. The first number is the boats that have done it. Each shows when it is due.
3. To chase one thing, choose it under **Show**. You then see only the boats that still have to do it.
4. Contact those owners. Their mobiles are in the table.

Each boat shows how many things it has left to do, or “Ready”. The columns are in the order things are done: race entry, fee, certificate, rating, crew list, going to start, start declaration and finish declaration. The finish declaration says “Not due” until the start, and does not count as something to do. From the start it says “Due” until the boat declares its finish or retirement, and then “Submitted” or “Retired”. After the start, the going to start column goes away: see “Follow race day” below.

If a boat is not starting, or the race is cancelled, everything but the fee says “Not needed”.

**To accept** means the entry is waiting for you. Press it to go to **Submissions**. Withdrawn and declined entries are named below the table.

## Check ratings and certificates

The app looks up each boat’s rating on the published IRC or YTC list, just after the race’s rating deadline. It uses the certificate the owner chose by then, or the primary if they chose none. A certificate issued after the day of the deadline does not count. The rating an owner types in is only for information.

1. Before the deadline, open **Entries** and choose the race.
2. Set **Outstanding** to Rating. Use the list below to put each boat right.
3. Set **Outstanding** to Certificate, and ask those owners which certificate they are using. If they have not said by the deadline, it shows “Primary, by default” and counts as done.
4. After the deadline, open the race’s entries again. Each rating should say “final”, or “set by office” if you set it.

What a missing rating says, and what to do:

- **Not on the list:** Neither the boat name nor the sail number is there. Check the class, name and sail number under **Boats**, or ask the owner about the certificate.
- **No exact match:** Only the name or only the sail number matches. Open the entry to see the near matches. If one is the boat, correct the name or sail number under **Boats**.
- **Listed more than once:** The boat has certificates with different ratings. Find out which applies and set the rating yourself.
- **Certificate not listed:** The boat is there, but not the certificate chosen, or it has no rating for its class. Check the certificate choice and class with the owner.
- **Certificate too late:** It was issued after the rating deadline. Decide whether to set a rating yourself.

After you correct a boat, the app looks it up again by itself, even after the deadline. If the owner sends the correction, accept it under Submissions first. A correction you make under **Boats** does not change the owner’s own page. If the name or sail number is different, a line there tells the owner.

**To set a rating yourself,** open the entry and then **Set the rating yourself**. Type the rating, choose the certificate, give a reason and press **Save**. Later look-ups do not change it. To go back, open the entry, press **Use the list instead**, then press it again.

**The lists** are read once a day and just after each rating deadline. **Boats** shows when each was last read. Press **Read the lists now** to read them straight away. If a list cannot be read, the app tries again by itself.

**For the administrator:** installing the app adds a task in Joomla called “ISORA Race Desk: look up ratings”, under System, Scheduled Tasks. It runs every 15 minutes. The website’s server must be able to reach www.topyacht.com.au and docs.google.com.

**The 2026 entries** were worked out from the race results. Their ratings say “from results”, and their certificates and start declarations say “Not recorded”. There is nothing to chase for them.

## When competitors see your changes

Everything you save reaches the public pages, and the owners it concerns, straight away. You can close the page as soon as it is saved.

**Two of you can work at the same time.** If you both change the same race, boat, owner, entry or season, both changes are kept. If you both change the same thing in it, such as a race’s fee, the second to save is told what the other one changed, and nothing is lost. Press **Cancel**, open it again and make your change.

**If you see “The website is busy”,** wait. The server has briefly refused a request, and the page tries again after about ten seconds. Everyone on one club Wi-Fi counts together, so if it happens often, ask the hosting company to raise the limit.

## Check crew lists

Owners invite their crew, then confirm who is sailing in each race. Each person looks after their own contact details.

An owner can name one person in the boat’s crew as its **crew manager**, to do this for them. The crew manager can also enter the boat in more races, and the owner owes the fee. The entry shows you who sent it, and the boat’s crew list shows the crew manager’s name. This is a person, not ISORA’s Crew Manager app.

Each list names one **Person In Charge**, who is responsible for the boat and crew in that race. It is the owner, unless they choose someone else who is sailing.

1. Open **Crew lists** and choose the race. You see who is aboard each boat and when the list last changed.
2. Contact owners whose list is not Confirmed. You can also find them under **Entries** by setting **Outstanding** to Crew list.
3. For the contact details, press **Emergency sheets**, then **Print**. Each boat’s sheet gives everyone’s mobile, shore contact and, if under 25, date of birth.
4. For distress beacons, use the safety list. See “Use the safety list” below.
5. Destroy printed copies after the race.

What each crew list status means:

- **Not confirmed:** The owner has not confirmed a list. They may have saved a draft, which you do not see.
- **Overdue:** Still not confirmed, and the due time has passed.
- **Some details missing:** The list is confirmed, but someone has not completed their details.
- **Changed, confirm again:** Someone on the list has dropped out, and it says who. The owner and the crew manager have been emailed, and need to confirm it again.
- **Confirmed:** The list is confirmed and everyone’s details are complete.
- **Not collected here:** The race office entered this boat, so collect its crew details from the owner.

Owners can change a list until the start. Changes after the due time are marked “After the deadline”.

**Double-handed** beside a boat means the owner has said it is sailing this race with two people aboard. Its list can then have two people at most. This does not change the boat’s class or rating. There is no separate double-handed class to enter. A boat already saved as IRC 2-Handed keeps that class.

**To correct a list,** including after the start, open the boat on **Crew lists**, tick who is sailing, check the **Person In Charge** and press **Save crew list**. You can also set or clear the double-handed tick there. You can choose only people who have joined that boat’s crew. **History** shows who changed what.

**To give one race its own due time,** open the race and fill in **Crew lists due**.

## Use the safety list

The safety list helps you match a distress signal to a boat or a person. For each boat in a race it shows the call sign, MMSI and EPIRB. For each person on the crew list it shows their mobile, PLB, AIS MOB device and shore contact. It marks the Person In Charge, and boats sailing double-handed.

1. Open **Race day** and choose the race. You can also choose one race under **Entries**.
2. Press **Safety list**. Press **Refresh** for the latest details.
3. To print it, press **Print** and allow pop-up windows.

Giving device numbers is optional, so a gap does not mean that nobody carries one. A boat you have not accepted yet is at the end of the list, marked NOT ACCEPTED YET. Find out whether it is sailing. The list also says where a boat has no crew list or has not confirmed it. A boat that is not starting stays on the list, marked NOT STARTING.

The EPIRB comes from the boat’s page under **Boats**. A number the owner adds gets there once the change is accepted under **Submissions**.

The list holds personal details, so give it only to people who need it and destroy printed copies after the race.

## Look after Crew Match

**Crew Match** puts crew who want a boat in touch with owners who have a place. People arrange it between themselves, so you only need to watch the listings.

- **Who sees what:** everyone signed in sees the boats with a place. Only the race office and owners with an accepted entry see the crew who are looking.
- **Phone numbers and emails:** two people see each other’s only after one asks and the other says yes. Listings do not show them, but people can type anything in their own description, so look out for that.
- **Races to choose from:** these appear only when a season is open for entry and its races are published.
- **Age:** it is for people of 18 and over.
- **Remove a listing:** on **Crew Match**, press **Remove listing**, then press it again. The person is not told, and can list again.

Listings come down by themselves after the last race chosen. A crew listing with no race chosen comes down after 90 days.

## Follow fees and payments

Payment is due when an owner enters. Once PayPal is switched on, they get a **Pay** button and can use a card or a PayPal account. Those payments record themselves.

1. Open **Fees** to see what each boat owes, what it has paid and the list of PayPal payments. Entries still waiting under **Submissions** count too, and the Races column says how many, such as “1 under Submissions”.
2. For a payment made any other way, open the boat and enter the amount, date, method and reference. If the boat’s first entry is still waiting, accept it first, because you cannot open the boat until then.
3. Press **Save**. The owner sees the new balance on My entries.

**To tell owners how else to pay,** press **Say how to pay** on the Fees page and write a note, such as the bank details and the reference to use. Owners see it with the amount due when they send an entry, and on My entries. Only people signed in to the website see it. If you leave it empty and PayPal is off, they are told to contact the race office.

**Entry fees are due once a boat has entered.** They are not refunded if the boat does not start or the race is cancelled.

**Switch on notices from PayPal** once, with the button on the Fees page, at the website’s public address. PayPal then tells the Race Desk about each payment, even if an owner closes the page before coming back. If ISORA changes its PayPal keys, such as from test to live, press it again.

**To refund a PayPal payment,** make the refund in PayPal. It shows under Fees by itself, or press **Check with PayPal** beside the payment. If you decline an entry that was paid for, Fees shows “refund due”. Nothing is refunded automatically.

**If a payment stays at “Clearing”,** press **Check with PayPal** beside it. The page then says what PayPal is waiting for, such as ISORA accepting the payment in its PayPal account. Do that in PayPal, and the payment then changes to “Paid”. If it does not, press the button again. “Not paid” means PayPal turned the payment down, and the owner can pay again.

**To switch PayPal on,** an administrator opens Components, ISORA Race Desk, Options, PayPal in Joomla. The Fees page links there while PayPal is not set up. They add ISORA’s PayPal keys. Leave it in test mode until you have tried it. In test mode no real money is taken.

To refund or correct a payment you recorded yourself, record a minus figure. A recorded payment cannot be changed or removed. The season’s currency is fixed once anybody has paid. A block or sponsor entry is one fixed fee, whatever the number of races.

**A boat paying per race** never pays more than the block entry fee for the season. Once it reaches that, Fees shows “capped at the block fee”. If the season has no block entry fee, there is no cap.

Accepting an entry also applies the entry type sent with it. If a competitor only changes the type, or you decline the entry, the type waits under Submissions as its own item. The fee changes when you accept it. If you decline it, the fee stays as it was and the competitor is not told, so let them know.

## Follow race day

Owners say beforehand whether they will start. After the start, they declare a finish or a retirement. Their guide asks them to do that within an hour of finishing or retiring.

1. Open **Race day** and choose the race. The line at the top counts who is starting and not starting, and after the start who has finished and retired.
2. After the due time, set **Show** to **Going to start to do** and contact those owners.
3. After the start, watch **not accounted for**. It counts boats that have not declared a finish or retirement. Set **Show** to **Finish declaration to do** to see them. Each owner’s mobile is in the table, and the name of the Person In Charge when it is someone else.
4. If the owner or the Person In Charge tells you directly, press **Edit** in the boat’s row, then **Going to start**, **Finish** or **Retirement**. A boat with a finish or retirement counts as having started, even if it said it would not. **Clear finish** or **Clear retirement** removes one recorded by mistake.
5. Press **Submitted** or **Retired** to read what the boat declared: the time, who declared it, any penalties, instructions from an authority and engine use. You can correct it there too. The line at the top names the boats that declared penalties or instructions. Read those before you score the race.
6. Press **Export finish times**, which is there once a boat has finished or retired, for a CSV file with each boat’s sail number, finish time and any RET or DNS code. DNS means the boat did not start. Enter it in Sailwave yourself. It also gives any penalties taken and any authority instructions, and says each boat’s IRC class and which boats are double-handed.

These are the boats’ own reports. They do not replace the radio or phone calls your sailing instructions ask for. A missing report is only marked, so you decide what it means for the result.

## Collect start declarations

The start declaration covers insurance, rules and risk. The owner or the Person In Charge signs it. Where its text says skipper, it means the Person In Charge. It is separate from the finish declaration on **Race day**. The owners’ guide asks for it before the start.

1. After the start, press the line about start declarations under **To do** on **Overview**. Or open **Race day**, choose the race and set **Show** to **Start declaration to do**.
2. Contact those owners. They can still sign on My entries.
3. To stop further signing, open the race and tick **Start declarations closed**. After that, or after a cut-off you set, neither the owner nor the Person In Charge can sign. The start alone does not close signing.

**To do** on **Overview** says for each race that has started how many boats have not signed. Boats that are not starting are not counted. The line goes once start declarations close.

## Send entries to Sailwave

1. Under **Entries**, choose the race.
2. Press **Export for Sailwave**. The CSV file has fleet, boat, sail number, design, club, owner, rating and IRC class.
3. Import that file into Sailwave as competitors.

If you leave the race on **All races**, you get each boat once with its primary rating on the list today.

## Make the YB Tracking fleet sheet

1. Open **Race day** and choose the race. You can also choose one race under **Entries**.
2. Press **YB fleet sheet**. An Excel file downloads in YB Tracking’s own layout.
3. Check it and fill in the gaps before you send it to YB Tracking.

The sheet lists the entries you have accepted, by boat name. Entries still under **Submissions** are not on it, and **Race day** says how many there are. Boats marked as not starting are left off. If a boat changes its mind after you have sent the sheet, send YB Tracking a new one.

- **Tracker ID:** filled in only for boats set to Own YB tracker.
- **Skipper and owner:** the skipper column gives the Person In Charge, and the owner column gives the owner.
- **IRC classes:** each IRC boat with a rating is put in the group for its class.
- **Double-handed boats:** an IRC boat whose crew list says it is sailing double-handed is also put in the group IRC 2-Handed. So is a boat already saved in the class IRC 2-Handed.
- **Country/Flag:** filled in only for Ireland, Northern Ireland, England, Wales and the UK, from the owner’s country.
- **Image:** the web address of the boat’s photo, or empty if there is none. It uses the photo under **Boats**. An owner’s new photo gets there once the change is accepted under **Submissions**.

## Publish results

1. In Sailwave, publish the results as a web page (.htm), or export a CSV. The .blw working file cannot be read.
2. Open **Sailwave results** and press **Choose a file**.
3. Read the list of things to check. It covers boats with a result but no entry, entries with no result, ratings that differ from the race’s own, and dates that do not match.
4. Check which race each result goes to. Match any unknown boat to one on file, add it or skip it.
5. Press **Save as draft**. The boats and results are saved together, or not at all if something goes wrong. Competitors see nothing yet.
6. Press **Publish**.

Results count as provisional unless the Sailwave file says they are final. To switch, press **Provisional** or **Final** beside the result set, then **Publish** again. **Take down** removes results from the public pages.

You can also import a competitor list. That adds new boats. The ratings in it are kept for information only.

## Look after boats, owners and clubs

Each has its own page with search and an **Add** button. A boat’s page shows its rating on the published list today and any the owner gave. You can add, change or remove the boat’s photo there too. You can delete a boat or owner only when nothing uses them. When an owner removes a boat that was never entered, it goes from your list too. A boat an owner has hidden stays here as before. A boat’s class and owner are copied when it enters, so change an existing entry under **Entries**.

**The club list** comes from **Clubs**. Owners choose their club from it. If theirs is missing, they choose “Not listed” and type the name. Add that club under **Clubs** so that others can choose it.

## Have details confirmed each year

ISORA is responsible for the personal details in the race desk. Each year from 1 November, owners and crew are asked on **Schedule** and **My entries** whether their details are still right. One press confirms them. Details saved or confirmed since 1 November count for the season that follows.

Open **Yearly check** to see who has confirmed. Set **Show** to **Everyone** to see all, with the date.

**To choose what happens to people who do not confirm:** press **Change this**.

- **Ask on the website only:** no emails go out and nothing is deleted. This is how it starts.
- **Also send two reminders by email:** the first goes out on 1 November and the second two weeks later. You can set another day for the first, for example to suit the AGM. If that day has passed when you switch reminders on, the first goes out within a day. The website must be able to send email.
- **Also send two reminders, then delete the details:** after the day under **Confirm by**, 31 October unless you change it, contact details, shore contact, date of birth and beacon numbers are deleted for good. The account, name on past records, boats, entries, signed start declarations and payments stay. Agree this and the date with the committee first.

Nobody’s details are deleted unless both emails could be sent, the second at least two weeks before. Nor are they deleted while the person is in a race still ahead, or within two weeks after one. If emails cannot be sent, the page says so.

Owners you added yourself have no account, so nobody is asked about their details. The page says how many there are. Check them under **Owners**.

**To publish ISORA’s privacy notice:** on the same page, press **Add the notice**, paste the text and press **Publish**. It is then linked from **Your details**, the **Register** page and the start declaration, where people say they have read it. Everyone can read it, so publish only the final text.

## Manage accounts

Owners and crew create their own website accounts from the **Register** page, which visitors see until they sign in. New accounts have no race office access. An administrator looks after accounts in Joomla.

- **Allow sign-up:** open Users, Manage, Options, User Options, and set Allow User Registration to Yes. Set New User Registration Group to Registered. While sign-up is off, an administrator has to add each person.
- **Confirm email addresses:** in the same place, set New User Account Activation to Self. People then confirm their address from an email before they can sign in, so the website must be able to send email. Add a captcha too, or expect spam accounts.
- **Give someone race office access:** in Joomla, open Users, Manage, open the person and tick the “Race office” group. They can then see every competitor’s contact details and fees. If there is no such group yet, make it under Users, Groups, with Registered as its parent. Then open Components, ISORA Race Desk, Options, Permissions, and allow “Work in the race office” for it. Super Users always have access.
- **See who has race office access, or take it away:** in Users, Manage, filter the list by the “Race office” group, then by “Super Users”. To take access away, open the person and untick the group.
- **Change how long people stay signed in:** open System, Plugins, Authentication - Cookie, and set the number of days. The guides for owners and crew say 180 days, so set the live website to the same.
- **Delete a person:** delete their account in Joomla. This happens at once and cannot be undone. Do not do it while they are racing or about to race, because you would lose their mobile number and shore contact. Deleting removes their contact details, shore contact, date of birth and beacon numbers, including those under **Owners**, where only the name stays. It also removes their crew places, Crew Match listings, and any start declaration signed for an entry that was declined or still waiting under **Submissions**. Their boats’ crew lists (names only) and race day records are removed two weeks after each race, so you still have them during it. A boat still waiting under **Submissions** stays on the safety list for as long. Accepted entries stay, with the boat, its MMSI and EPIRB numbers and the owner’s name. Each keeps the owner’s choice of primary or secondary certificate, so the race still uses it. Each also keeps its signed start declaration: who signed, when, and which version of the wording. Open the entry under **Entries** to see it, and press the wording version to read the text that was signed. Payments stay too, and so does their name on other boats’ past crew lists.

Competitors should use one account per boat. If a second account adds the same boat, you get a duplicate.

## Link from the ISORA website

**For the website menu,** add a menu item in Joomla of type ISORA Race Desk, Race desk, and choose the page it opens. Register and Crew Match can each have their own menu item.

**For articles and emails,** open **Website links** to copy the address of any page or single race. The same page gives tables to paste into an article, which you need to paste again after a change.

## Send entries to another race office

Another race office, such as Pwllheli, can read each race’s accepted entries into its own software. It gets the boats, owners, certificates, ratings and IRC classes, whether each rating was looked up or set by you, whether each boat is starting or sailing double-handed, and any finish or retirement. It gets no contact or crew details.

1. Open **Website links** and press **Make a key**.
2. Copy the key straight away, because it is shown only once.
3. Give the key and the address shown there to the other race office privately.

Making a new key stops the old one. **Switch off** ends access.

## What the public can see

Each race’s page shows its details and race documents. The Entry lists page starts with every boat entered in the season, and how many races of each series it is in. Choose a race to see its own list, which shows boat, sail number, design, class, club, owner, rating, certificate in use, entry status, whether the boat is sailing double-handed and whether the start declaration is signed. Boats you have not accepted yet can be on it too, without the owner’s name. A small picture of the boat comes first, if it has a photo. Crew names, phone numbers, emails, addresses, dates of birth, shore contacts and safety device numbers are never public. Owners, and any crew manager they name, see their crew’s names, whether each person’s details are complete, and any PLB or AIS MOB number they have given.

© 2026 ISORA
RACEDESKGUIDE;

# Hooks: how the parts are joined

The pages in `app/` know nothing about crew lists, payments or race day. Those are in `host/*.js` and need the server. Each of those files adds what it has to the pages through a **hook**: a function (or a text) it puts in the shared object `PLUG` under an agreed name. A page asks for it at the right place.

```js
// app/public.js, in the list of what an entry still needs
...(PLUG.need?.(entry, race) || []),

// host/crew.js, which adds the crew list to it
PLUG.need = (entry, race) => [['Crew list', state, deadline]];
```

- For the pages in `app/` every hook is optional: a page always asks with `PLUG.name?.()` and must work without an answer. The files in `host/` are always loaded together, in the order below, and may rely on the ones before them.
- To find who calls a hook, search for `PLUG.name`. To find who fills it, search for `PLUG.name =`.
- **When two files fill the same hook, the later file keeps the earlier one's function and calls it inside its own.** `host/raceday.js` does this with `need`: it takes over what `host/crew.js` put there, adds the race day lines, and leaves the crew list out for a boat that is not starting. So the order of the files matters. It is: `crew`, `crew-member`, `crew-owner`, `crew-office`, `crew-sheets`, `details`, `entrymail`, `boats`, `pay`, `raceday`, `manager`, `ratings`, `finder`, `photo`, `papers`, `safety`, `guide`, `privacy`. Before all of them come `sync`, which makes the shared object `Host`, and then `host.js` or, in Joomla, `joomla/js/joomla.js`.
- `crew` in the tables below stands for all the `crew` files together.
- Files also wrap whole pages and dialogs the same way: they keep `VIEW.x` or `DLG.x` in a variable and put their own function in its place. `DLG.profile` in `host/crew-member.js` is a short example. The race office's menu (`DESK`) and the columns of its list of entries (`entryCols`) are lists that files insert into.

A **state** below is `[colour, words]`. The colour is `ok`, `warn`, `bad` or empty, and `chip(...state)` draws it. "Something to show" is HTML, or nothing.

## Pages for owners, crew and visitors

Called from `app/public.js` unless it says otherwise.

| Hook | Where it shows, and what it gives | Filled by |
| --- | --- | --- |
| `tabs(all)` | The menu: is given the pages and gives them back changed. Called from `app/core.js` | `finder` |
| `hero()` | Something at the top of the schedule | `finder` |
| `steps(race)` | More deadlines for a race: `[[label, clock time]]`. Also used by the race office. Only for deadlines to show: for the crew list's own deadline use `crewDue` | `crew` |
| `racePapers(race)` | The documents on a race's page | `papers` |
| `mineFirst()` | What comes before everything else on My entries: invitations to answer | `crew` |
| `account()` | The account's `{ name, email }`, to fill in Your details the first time | `crew` |
| `mine()` | More sections on My entries | `crew`, `pay`, `manager` |
| `nowIds()` | The entries shown in the "Your next race" panel, so that they are not shown twice | `raceday` |
| `crewOnly()` | True for someone who is here as crew, who is then not asked for a boat | `crew` |
| `need(entry, race)` | What an entry still needs: `[[label, state, deadline]]` | `crew`, `raceday` |
| `fee(entry, race)` | The state of the entry's fee | `pay` |
| `waiting(race)` | What an entry says while it waits to be accepted. Also called from `manager` | `pay` |
| `notStarting(entry)` | Whether the owner said the boat is not going to start, so that only the fee is still asked for | `raceday` |
| `head(entry, past)` | The state at the top of an entry | `raceday` |
| `act(entry)` | More buttons on an entry before the race | `crew`, `raceday` |
| `after(entry)` | The buttons once the race has started | `raceday` |
| `boat(boat)` | More buttons on one of the owner's boats | `crew` |
| `boatAway(boat id)` | The button "Remove boat" or "Hide boat" in the dialog "Edit boat" | `boats` |
| `hiddenBoats()` | The boats the owner has hidden, below the others | `boats` |
| `boatPhoto(boat)` | The boat's picture | `photo` |
| `listPhoto(entry)` | The boat's small picture in an entry list | `photo` |
| `boatForm(boat)`, `boatSafety(boat)` | More fields in the boat dialog, shared with the race office | `photo`, `safety` |
| `person(person)` | More fields in "Your details" | `crew` |
| `privacy` | A text added to the privacy line there | `crew` |
| `notice()` | A link to the privacy notice, or nothing while there is none. Called from `app/public.js` ("Your details" and the start declaration) and `finder` | `privacy` |
| `payText(season id)` | A line about paying in the "Choose races" dialog | `pay` |
| `sentEntry(season id, boat id)` | Runs after an entry was sent. Opens the dialog for paying | `pay` |

## Race office pages

| Hook | Where it shows, and what it gives | Called from | Filled by |
| --- | --- | --- | --- |
| `todo(season)` | Lines for "To do" on the overview: `[[words, page]]` | `admin.js` | `crew`, `pay`, `raceday`, `ratings` |
| `officeNeed(entry, race)` | The state of the crew list, or `null` when none is needed | `admin.js`, `crew` | `crew`, `raceday` |
| `officeTwo(entry)` | Whether the boat sails double-handed | `admin.js`, `raceday` | `crew` |
| `crewDue(race)` | When the race's crew lists are due, as a clock time, or empty when the season collects none | `admin-day.js`, `admin-entries.js`, `admin-season.js` | `crew` |
| `officePic(entry)` | The name of the Person In Charge | `admin-day.js`, `raceday` | `crew` |
| `officeDay(entry, race)` | The state of the race day: before the start whether the boat starts, afterwards how the race ended for it | `admin-entries.js`, `raceday` | `raceday` |
| `officeStart(entry, race)` | Whether the boat is going to start | `admin-day.js` | `raceday` |
| `officeFinish(entry, race)` | The finish declaration: submitted, retired, due or not due yet | `admin-day.js` | `raceday` |
| `officeDayBy(race)` | By when owners say whether they will start | `admin-day.js` | `raceday` |
| `officeOut(entry)` | Whether the boat said it is not starting | `admin.js` | `raceday` |
| `officeDayCell(entry, label)` | A boat's cell on Race day: its state, which opens what was declared, or a button to record something | `admin-day.js` | `raceday` |
| `officeDayCounts(race, entries)`, `officeDayExport(race, entries)` | How many boats start, finished and retired, and the export button | `admin-day.js` | `raceday` |
| `online(season id, boat)` | How much a boat has paid through PayPal. Of the boat only `portal` is read | `admin.js`, `admin-fees.js` | `pay` |
| `entryRating(entry, race, boat)` | The rating part of an entry's dialog | `admin-entries.js` | `ratings` |
| `raceTools(race id)` | Buttons above the list of entries when one race is chosen, and on Race day | `admin-entries.js`, `admin-day.js` | `raceday`, `papers`, `safety` |
| `inboxNote()`, `inboxFee(item)` | A note on Submissions, and what a boat there still owes, as a state | `admin-inbox.js`, `admin-day.js` | `pay` |
| `lists()` | How the last reading of the rating lists went | `admin-people.js` | `ratings` |
| `boatRating(boat)` | What the lists say about a boat | `admin-people.js` | `ratings` |
| `feesTop(season)`, `feesExtra(season)` | The top and the bottom of the Fees page | `admin-fees.js` | `pay` |
| `paidOnline(season id)` | Whether anybody has paid through PayPal for the season, so that its currency is fixed | `admin-season.js` | `pay` |
| `onlineList(season id, boat id)` | One boat's PayPal payments | `admin-fees.js` | `pay` |
| `seasonForm(season)` | Accepting entries automatically, in the season dialog | `admin-season.js` | `pay` |
| `seasonSave(values)` | Turns that field into a part of the season's record | `admin-season.js` | `pay` |
| `raceForm(race, season)` | The crew list deadline in the race dialog | `admin-season.js` | `crew` |
| `raceDocs(race)` | The documents in the race dialog | `admin-season.js` | `papers` |
| `raceSaved(was, values)` | Runs after a race was saved. Deletes a document that was replaced | `admin-season.js` | `papers` |
| `share()` | More on the Website links page: the entries feed | `admin-share.js` | `raceday` |
| `pages` | More pages that can be linked to from the website: `[[name, page]]` | `admin-share.js` | `finder`, `guide`, `privacy` |
| `menuHelp` | How to add a page to the website's menu | `admin-share.js` | `joomla` |

## Between the files in `host/`

| Hook | What it gives | Called from | Filled by |
| --- | --- | --- | --- |
| `picName(entry id)`, `picOther(entry id)` | The Person In Charge of one of my entries; the second only if it is not the owner | `raceday` | `crew` |
| `crewNeed(crew list, race, draft)`, `startNeed(day, race)` | The line about the crew list, and about starting, for any entry. `draft` is the draft that waits to be confirmed, if there is one | `manager` | `crew`, `raceday` |
| `managedBoat(owner, boat id)`, `managedEntry(owner, entry id)` | A boat this person is crew manager of, and one of its entries, for the dialogs an owner also uses | `crew`, `raceday` | `manager` |
| `officeManager(entry)` | The name of the boat's crew manager, for the race office | `crew` | `manager` |
| `crewDevices(person)` | A crew member's personal locator beacon and AIS device, for the owner | `crew` | `safety` |
| `guide(name)` | A link to the owners' or crew guide | `finder` | `guide` |
| `written(text)` | Draws a text written in the guides' simple Markdown | `privacy` | `guide` |
| `noticeOffice()` | The privacy notice's part of the page Yearly check | `details` | `privacy` |
| `payHelp`, `payLink` | Where an administrator sets up PayPal | `pay` | `joomla` |

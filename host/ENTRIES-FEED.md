# Race entries for other race software

A read-only feed of ISORA's races and the boats entered in each. It was made for the Pwllheli race office.

## Getting in

The ISORA race office makes a key under Race office, Website links. Send it with every request as a header:

    X-Api-Key: isora_…

`Authorization: Bearer isora_…` works too, unless the web host holds that header back. Never put the key in the address. Making a new key stops the old one at once.

## Addresses

In the Joomla extension, each address starts `https://WEBSITE/index.php?option=com_racedesk&format=json&task=`:

| Address | Gives |
| --- | --- |
| `api.races` | Every published race |
| `api.races&entries=1` | The same, with each race's boats |
| `api.entries&race=RACE_ID` | One race and its boats |

In the version that runs outside Joomla, they are `api.php?a=races`, `api.php?a=races&entries=1` and `api.php?a=race&id=RACE_ID`.

A list of races is `{ "generated": …, "races": [ … ] }`; with `entries=1` each race also has `entries`. One race is `{ "generated": …, "race": { … }, "entries": [ … ] }`. `generated` is the time of the answer.

Answers are JSON in UTF-8. Times are UTC, such as `2027-05-08T07:00:00Z`. A race's `date` is its local date.

## A race

`id`, `code` (as in Sailwave), `name`, `date`, `start` (null until a time is set), `status`, `from`, `to`, `miles`, `rating_deadline` (null if none).

`status` is `scheduled`, `postponed` or `cancelled`. Cancelled races are sent too.

## An entry

Only accepted entries are sent. Withdrawn and declined boats drop out, so replace your list each time instead of adding to it.

| Field | Meaning |
| --- | --- |
| `id`, `boat`, `sail_number`, `type`, `class`, `club`, `skipper` | The boat and who is entering it |
| `rating_system` | `IRC` or `YTC`, from the class |
| `rating` | The rating for this race, from the certificate below. YTC numbers are sent as 0.902 for a published 902. Null when the boat has no match on the published list and the race office has not set a rating |
| `rating_source` | `list`: looked up in the published IRC or YTC list. `office`: set by the ISORA race office instead. `results`: taken from a finished season's results. `entered`: typed in before ratings were looked up. Null when there is no rating |
| `rating_final` | `true` once the race has its rating: looked up just after the rating deadline, or set by the race office. Until then it is today's list and can still change, or there is none yet |
| `certificate` | `primary` or `secondary` |
| `certificate_source` | `declared`: the owner chose it, or the race office recorded their choice. `assumed`: nobody said, so primary applies. `office`: the race office set it after the deadline |
| `certificate_declared_at` | When that choice was made. Null if it was not declared |
| `certificate_issued` | Issue date of that certificate on the published list. Null if the rating was set by the race office |
| `certificate_number` | Its number on the published list. Null if the rating was set by the race office |
| `secondary_available` | Whether the boat has a secondary certificate on the list |
| `irc_class` | `IRC Class 0`, `IRC Class 1` or `IRC Class 2`, from the season's rating bands and the rating above; null while there is no rating, or for a boat not rated under IRC |
| `double_handed` | true when the owner's crew list for this race says the boat sails double-handed, and for a boat entered in the old class IRC 2-Handed |
| `starting` | `yes`, `no`, or null if nobody has said. It comes from the owner, their crew manager, the Person In Charge or the race office. Always `yes` once the boat has finished or retired |
| `retired_at`, `finished_at` | As declared by the owner or the Person In Charge, or recorded by the race office. Null if nobody has |

The rating and certificate can still change after `rating_final` is true if the ISORA race office corrects them, so read the feed again before working out results.

No phone numbers, email addresses, crew names or notes are sent.

## Errors

`{"error": "…"}` with status 401 for a missing or wrong key, and 404 when the feed is switched off or the race is not known.

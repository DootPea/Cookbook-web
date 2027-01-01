# Cookbook (phone app)

The phone version of the Cookbook meal planner. It reads and saves the same data as the desktop app, so the phone,
the desktop and Claude all share one set of recipes, plans, shopping lists and ratings.

This repo is public and holds **only the app**. The data lives in the separate, private **Cookbook** repo, and no
recipes, plans, ratings or tokens belong here.

This page is a plain-English guide. The code files have notes inside them too, written for someone who is new to coding.

**On this page:** [What it does](#what-it-does) · [Setting it up](#setting-it-up-on-your-phone) ·
[Getting updates](#getting-updates) · [What each file is for](#what-each-file-is-for) ·
[How it works](#how-it-works) · [Common changes](#where-to-look-for-common-changes) · [Word list](#word-list)

## What it does

- **Recipes:** search by name, tag or ingredient, and read the full recipe with its wine match and your ratings.
  The Portions buttons scale the ingredients.
- **Cooking Mode:** a switch on each recipe that keeps the screen on while a recipe is open.
- **Plan:** the week's meals by day, with portions and leftovers. Tap the box to tick a meal off, tap the meal to open
  its recipe, or tap the dots to move it to another day.
- **Shopping:** tick items off in the shop, hide ticked items, and add extras.
- **Rate:** star ratings (halves too), "would cook again" and your thoughts, for a recipe or as general feedback.

New recipes, new meal plans and building the shopping list from a plan are done in the desktop app, or by Claude.

## Setting it up on your phone

1. Open the app's web address in Brave or Chrome on your phone.
2. Tap the settings cog and paste a GitHub **fine-grained personal access token** that has access to only the
   Cookbook repo, with **Contents: Read and write**. The token is stored only on that phone.
3. In the browser's menu, choose **Add to Home screen** (or **Install app**).

## Getting updates

There is nothing to install. GitHub puts the newest version on the web address by itself, usually within a few
minutes of a change. Close the app fully and open it again with a signal to pick it up.

## What each file is for

| File | What it's for |
| --- | --- |
| `index.html` | The page itself. Mostly an empty frame: the top strip, a blank middle and the four tabs. |
| `app.js` | Everything you see and tap: draws each screen, reacts to taps and talks to GitHub. |
| `logic.js` | The rules: dates, amounts, scaling, searching and making changes. Draws nothing. |
| `styles.css` | How it looks: colours, sizes and spacing, in light and dark. |
| `sw.js` | Keeps a copy of the app on the phone so it opens with no signal. |
| `manifest.webmanifest` | What the phone needs to add it to the home screen: name, colours and icons. It can't hold notes, so it's explained here. |
| `icons/` | The home screen icon in different sizes. |
| `tests/logic.test.js` | Automatic checks that the rules in `logic.js` still work. |
| `.gitattributes` | A setting for git about how lines of text end. Safe to ignore. |

If you want to read the code, start with the notes at the top of `logic.js`, which explain the words used, then the
ones at the top of `app.js`.

## How it works

**Drawing the screen.** The app keeps everything it knows in one place, called `state`: which screen is showing, which
week, the data. A tap changes something in `state`, and then the whole screen is drawn again from it.

**Saving a change.** Ticking off onions goes like this:

1. The change joins a waiting list stored on the phone, and the tick appears straight away.
2. The app reads the latest shopping list from the Cookbook repo on GitHub.
3. It makes your change to that latest copy, and saves it back.

Step 2 is why changes made on the desktop or by Claude at the same time are kept and not overwritten. If someone
else saves between steps 2 and 3, GitHub refuses the save and the app goes round again.

**With no signal.** The app opens from its stored copy and shows the last data it loaded. Your changes stay on the
waiting list and are sent when the connection comes back. The label at the top says how many are waiting.

**Sharing with the desktop app.** The two apps never talk to each other directly. Each one talks to the private
Cookbook repo, which holds the master copy:

```
phone app  <-->  private Cookbook repo on GitHub  <-->  desktop app
                            ^
                            |
                          Claude
```

The layout of the data files is explained in that repo's README.

## Where to look for common changes

| To change... | Look in... |
| --- | --- |
| Colours | The lists at the top of `styles.css` (one for light, one for dark). Match them in the desktop app. |
| Wording on a screen | `app.js`, in that screen's function, such as `renderShopping` |
| The tabs along the bottom | `index.html` |
| How amounts are rounded or searches work | `logic.js`, and the same rule in the desktop app's `cookbook_core.py` |
| What happens when something is tapped | `app.js`, under "Taps, typing and forms" |

## Word list

- **HTML, CSS, JavaScript:** the three languages of web pages. HTML is what's on the page, CSS is how it looks and
  JavaScript (`.js`) is what it does.
- **Repo:** short for repository, a project folder kept on GitHub along with every past version of it.
- **GitHub Pages:** the free GitHub service that turns this repo into a web page your phone can open.
- **Token:** a long password-like code that lets the app into your private Cookbook repo. Treat it like a password.
- **Sync:** making the copies on the phone, the desktop and GitHub match.
- **Service worker:** the small helper (`sw.js`) that lets a web app open with no signal.

## Checking the code still works

You never need to do this to use the app. With [Node](https://nodejs.org) installed, run
`node tests/logic.test.js` in a terminal in this folder.

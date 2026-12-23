# Cookbook (phone app)

The phone version of the Cookbook meal planner. It reads and saves the same data files as the desktop app,
which live in the private **Cookbook** repo on GitHub, so the phone, the desktop and Claude all share one copy.
No recipes, plans or ratings are stored in this repo: it only holds the app.

## What it does

- **Plan:** this week's meals by day, with portions and leftovers. Tap the box to tick a meal off; tap the meal to open its recipe.
- **Shopping:** tick items off in the shop, hide ticked items, and add extras.
- **Recipes:** search by name, tag or ingredient, and read the full recipe with your ratings.
- **Cooking Mode:** a switch on each recipe that keeps the screen on while a recipe is open.
- **Rate:** star ratings, "would cook again" and your thoughts, for a recipe or as general feedback.

It keeps the last-loaded data on the phone, so it still works with no signal. Changes made offline are saved on
the phone and sent to GitHub when the connection comes back. Each change is re-applied to the latest copy of the
file, so edits made on the desktop or by Claude at the same time are kept rather than overwritten.

## Setting it up on your phone

1. Open the app's web address in Chrome on your phone.
2. Tap the settings cog and paste a GitHub **fine-grained personal access token** that has access to only the
   Cookbook repo, with **Contents: Read and write**. The token is stored only on that phone.
3. In Chrome's menu, choose **Add to home screen** (or **Install app**).

## Files

`index.html`, `styles.css` (the look), `app.js` (screens and syncing), `logic.js` (data rules shared with the tests),
`sw.js` (keeps the app available offline), `manifest.webmanifest` and `icons/` (home screen icon).

Tests: `node tests/logic.test.js`

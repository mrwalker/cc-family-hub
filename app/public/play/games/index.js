/**
 * The games a family can play on the hub, one move at a time (docs/games.md#playing-on-the-hub).
 *
 * Each game is a module with:
 *   id, name, emoji, players: { min, max }, howTo
 *   setup(n)                → the starting state for n players
 *   turn(state)             → the index of the player to move, or null when it's over
 *   check(state, move)      → why the move can't be made, or null
 *   apply(state, move)      → the state after it
 *   result(state)           → null while it's on, { winners: [index] } or { draw: true } after
 *   summary(state, names)   → one line for its card ("Move 12", "Sam 5 · Riley 3")
 *   draw(canvas, state, colors, hint), hit(state, x, y, w, h)   for the play page
 *
 * The Worker imports the rules from here, so a move is checked where the match is kept.
 * The page imports the same files, so it can show a move before sending it.
 */

import * as fourInARow from "./four-in-a-row.js";
import * as dotsAndBoxes from "./dots-and-boxes.js";

export const GAMES = [fourInARow, dotsAndBoxes];

export const gameById = id => GAMES.find(g => g.id === id) || null;

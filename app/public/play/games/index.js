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
 *   draw(canvas, state, colors, hint), hit(state, x, y, w, h, hint)   for the play page:
 *     hit returns the move a tap means. For a move of two taps or more (pick up a piece, then
 *     put it down) it returns { …, partial: true } until the move is whole; the page passes
 *     it back as hint on the next tap, and draw shows it.
 *   verb                    → the button that makes the move ("Drop", "Move"); "Play" if absent
 *   sides                   → optional [{ name, color }] per player, for games whose pieces
 *                             have their own colors (White and Black) instead of each player's
 *   aspect                  → optional height / width for the page's board (1 for a square
 *                             board); 0.62 if absent
 *   actions(state)          → optional [{ label, move }]: moves made with a button, not the
 *                             board ("Pass", "Resign")
 *
 * The Worker imports the rules from here, so a move is checked where the match is kept.
 * The page imports the same files, so it can show a move before sending it.
 */

import * as fourInARow from "./four-in-a-row.js";
import * as dotsAndBoxes from "./dots-and-boxes.js";
import * as checkers from "./checkers.js";
import * as reversi from "./reversi.js";
import * as chess from "./chess.js";
import * as go from "./go.js";

export const GAMES = [fourInARow, dotsAndBoxes, checkers, reversi, chess, go];

export const gameById = id => GAMES.find(g => g.id === id) || null;

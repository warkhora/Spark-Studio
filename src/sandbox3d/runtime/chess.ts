/* 3D chess with the complete rules. People click a piece and then a square; agents use the actions. */

import { Chess, type PieceSymbol, type Square } from "chess.js";
import * as THREE from "three";
import { chessBoard, chessPiece, type PieceName } from "../recipes";
import type { V3 } from "../types";
import type { Engine } from "./engine";
import type { Script } from "./script";

const NAMES: Record<PieceSymbol, PieceName> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const FILES = "abcdefgh";
const WHITE = { body: { color: "#efe3cb", roughness: 0.28, clearcoat: 0.7 } };
const BLACK = { body: { color: "#2a1c17", roughness: 0.25, clearcoat: 0.8 } };
const at = (sq: string): V3 => [FILES.indexOf(sq[0]) - 3.5, 0, 4.5 - Number(sq[1])];

export function startChess(e: Engine, script: Script) {
  const game = new Chess();
  /** square → object id */
  let board = new Map<string, string>();
  let taken = { w: 0, b: 0 };
  let from: Square | null = null;
  let resigned: string | null = null;
  const marks = new THREE.Group();
  marks.userData.ghost = true;

  e.assets["chess-board"] ??= chessBoard();
  for (const n of Object.values(NAMES)) e.assets[`chess-${n}`] ??= chessPiece(n);

  const setUp = () => {
    for (const id of [...e.objs.keys()]) if (id.startsWith("chess:")) e.remove(id);
    board = new Map();
    taken = { w: 0, b: 0 };
    from = null;
    e.add({ id: "chess:board", asset: "chess-board" }, true);
    let n = 0;
    for (const row of game.board())
      for (const p of row) {
        if (!p) continue;
        const id = `chess:${p.color === "w" ? "white" : "black"}-${NAMES[p.type]}-${++n}`;
        e.add({ id, asset: `chess-${NAMES[p.type]}`, position: at(p.square), rotation: [0, p.color === "w" ? 180 : 0, 0], materials: p.color === "w" ? WHITE : BLACK }, true);
        board.set(p.square, id);
      }
    e.scene.add(marks);
    mark();
  };

  const ring = (sq: string, color: number, size: number) => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(size, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false }));
    const [x, , z] = at(sq);
    m.position.set(x, 0.012, z);
    m.userData.ghost = true;
    marks.add(m);
  };
  const mark = () => {
    marks.clear();
    const last = game.history({ verbose: true }).pop();
    if (last) for (const s of [last.from, last.to]) ring(s, 0xe0b23a, 0.46);
    if (from) {
      ring(from, 0x2dd4bf, 0.46);
      for (const m of game.moves({ square: from, verbose: true })) ring(m.to, 0x2dd4bf, m.captured ? 0.46 : 0.16);
    }
    e.touch();
  };

  const turn = () => (game.turn() === "w" ? "White" : "Black");
  const over = (): string | null => {
    if (resigned) return `${resigned} resigned. ${resigned === "White" ? "Black" : "White"} wins.`;
    if (!game.isGameOver()) return null;
    if (game.isCheckmate()) return `Checkmate. ${turn() === "White" ? "Black" : "White"} wins.`;
    return game.isStalemate() ? "Draw by stalemate." : game.isThreefoldRepetition() ? "Draw by repetition." : game.isInsufficientMaterial() ? "Draw: not enough pieces left." : "Draw by the fifty-move rule.";
  };
  const publish = () => {
    script.state = { game: "chess", turn: turn(), move: game.moveNumber(), fen: game.fen(), moves: game.history().slice(-16).join(" "), check: game.isCheck(), result: over() };
    e.hud = over() ?? `${turn()} to move${game.isCheck() ? ", in check" : ""}`;
  };

  const play = (move: string | { from: string; to: string; promotion?: string }) => {
    if (over()) throw new Error(`The game is over: ${over()}`);
    script.settle();
    let m;
    try {
      m = game.move(move);
    } catch {
      throw new Error(`“${typeof move === "string" ? move : `${move.from}${move.to}`}” isn't a legal move for ${turn()}. Legal moves: ${game.moves().join(", ")}`);
    }
    const piece = board.get(m.from)!;
    const gone = m.isEnPassant() ? `${m.to[0]}${m.from[1]}` : m.to;
    const victim = m.captured ? board.get(gone) : undefined;
    if (victim) {
      const side = m.color === "w" ? "w" : "b";
      const n = taken[side]++;
      script.glide(victim, [m.color === "w" ? 5.4 + Math.floor(n / 8) * 0.8 : -5.4 - Math.floor(n / 8) * 0.8, 0, (m.color === "w" ? 1 : -1) * (3.4 - (n % 8) * 0.85)], 0.7, 1.4);
      board.delete(gone);
    }
    board.delete(m.from);
    board.set(m.to, piece);
    script.glide(piece, at(m.to), 0.55, m.piece === "n" ? 1.1 : 0.35);
    if (m.isKingsideCastle() || m.isQueensideCastle()) {
      const r = m.from[1];
      const [a, b] = m.isKingsideCastle() ? [`h${r}`, `f${r}`] : [`a${r}`, `d${r}`];
      const rook = board.get(a)!;
      board.delete(a);
      board.set(b, rook);
      script.glide(rook, at(b), 0.55, 0.9);
    }
    if (m.promotion) {
      script.settle();
      e.remove(piece);
      const id = `chess:${m.color === "w" ? "white" : "black"}-${NAMES[m.promotion]}-p${game.history().length}`;
      e.add({ id, asset: `chess-${NAMES[m.promotion]}`, position: at(m.to), rotation: [0, m.color === "w" ? 180 : 0, 0], materials: m.color === "w" ? WHITE : BLACK }, true);
      board.set(m.to, id);
    }
    from = null;
    mark();
    publish();
    e.emit("moved-piece", m.san);
    return { played: m.san, by: m.color === "w" ? "White" : "Black", captured: m.captured ? NAMES[m.captured] : undefined, next: over() ?? `${turn()} to move${game.isCheck() ? " (check)" : ""}` };
  };

  script.turn = () => (over() ? null : turn());
  script.over = over;
  script.actions.set("move", {
    description: "Play a move for the side whose turn it is. args: { move: “Nf3” } (standard notation) or { from: “g1”, to: “f3”, promotion?: “q” }",
    run: (a: unknown) => {
      const x = (typeof a === "string" ? { move: a } : (a ?? {})) as { move?: string; from?: string; to?: string; promotion?: string };
      if (x.move) return play(/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(x.move) ? { from: x.move.slice(0, 2), to: x.move.slice(2, 4), promotion: x.move[4] } : x.move);
      if (x.from && x.to) return play({ from: x.from, to: x.to, promotion: x.promotion ?? "q" });
      throw new Error("Say which move: { move: “e4” }");
    },
  });
  script.actions.set("legal_moves", { description: "All legal moves right now", run: () => ({ turn: turn(), moves: game.moves(), board: game.ascii() }) });
  script.actions.set("resign", {
    description: "The side to move gives up",
    run: () => {
      resigned = turn();
      publish();
      return over();
    },
  });
  script.actions.set("new_game", {
    description: "Set up the pieces again",
    run: () => {
      game.reset();
      resigned = null;
      setUp();
      publish();
      return "White to move";
    },
  });

  const squareOf = (id: string | null, point: V3 | null): Square | null => {
    if (id) for (const [sq, p] of board) if (p === id) return sq as Square;
    if (!point) return null;
    const f = Math.round(point[0] + 3.5), r = Math.round(4.5 - point[2]);
    return f >= 0 && f < 8 && r >= 1 && r <= 8 ? (`${FILES[f]}${r}` as Square) : null;
  };
  script.listen("click", (h: { id: string } | null, point: V3 | null) => {
    const sq = squareOf(h?.id ?? null, point);
    if (!sq) {
      from = null;
      return mark();
    }
    if (from && game.moves({ square: from, verbose: true }).some((m) => m.to === sq)) return play({ from, to: sq, promotion: "q" });
    from = game.get(sq)?.color === game.turn() ? sq : null;
    mark();
  });
  // pieces glide whether or not the scene is "playing"
  const tick = () => {
    if (e.script !== script) return void marks.removeFromParent();
    if (!e.playing && script.busy()) {
      script.after(1 / 60);
      e.touch();
    }
    setTimeout(tick, 16);
  };
  setTimeout(tick, 16);

  setUp();
  publish();
}

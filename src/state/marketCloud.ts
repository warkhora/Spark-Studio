/* The Marketplace in Firestore. Loaded when someone opens it.

   marketplace_items/{id}                 what the list shows (firestore.rules says who may write it)
   marketplace_items/{id}/content/0,1,…   the files or the skill, gzipped, in pieces
   marketplace_items/{id}/content/cover   the big picture */

import { collection, doc, getDoc, getDocs, increment, limit, onSnapshot, orderBy, query, serverTimestamp, startAfter, updateDoc, writeBatch, type QueryDocumentSnapshot } from "firebase/firestore";
import { auth, db } from "@/core/firebase";
import { normalizeCustomTheme, type CustomTheme } from "@/core/theme";
import { isAdmin, OFFICIAL_NAME } from "@/core/market/admin";
import { pack, picture, readItem, unpack, type MarketItem, type MarketType, type ProjectKind } from "@/core/market/pack";

const ITEMS = "marketplace_items";
const PAGE = 60;

function explain(e: unknown): Error {
  const code = String((e as { code?: string }).code ?? "").replace(/^firestore\//, "");
  const text: Record<string, string> = {
    "permission-denied": "The Marketplace refused that. Sign in again, then try once more.",
    unavailable: "Couldn't reach the Marketplace. Check your internet connection.",
    "resource-exhausted": "The Marketplace is over its limit for today. Try again tomorrow.",
    "invalid-argument": "That's too big for the Marketplace.",
    "not-found": "That isn't in the Marketplace any more.",
  };
  return text[code] ? new Error(text[code]) : (e as Error);
}

/** Firestore waits for a connection for ever */
const within = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("Couldn't reach the Marketplace. Check your internet connection.")), ms))]).catch((e) => {
    throw explain(e);
  });

let last: QueryDocumentSnapshot | null = null;

export async function list(more: boolean): Promise<{ items: MarketItem[]; more: boolean }> {
  const q = more && last ? query(collection(db, ITEMS), orderBy("updatedAt", "desc"), startAfter(last), limit(PAGE)) : query(collection(db, ITEMS), orderBy("updatedAt", "desc"), limit(PAGE));
  const r = await within(getDocs(q), 20_000);
  // without a connection Firestore answers from its empty cache
  if (r.metadata.fromCache && r.empty) throw new Error("Couldn't reach the Marketplace. Check your internet connection.");
  last = r.docs[r.docs.length - 1] ?? null;
  return { items: r.docs.map((d) => readItem(d.id, d.data())).filter((x): x is MarketItem => !!x), more: r.docs.length === PAGE };
}

const part = (id: string, name: string) => doc(db, ITEMS, id, "content", name);

export async function content(item: MarketItem): Promise<unknown> {
  const docs = await within(Promise.all(Array.from({ length: item.chunks }, (_, i) => getDoc(part(item.id, String(i))))), 40_000);
  const texts = docs.map((d) => d.data()?.text as unknown);
  if (!texts.length || texts.some((t) => typeof t !== "string")) throw new Error("That isn't in the Marketplace any more.");
  return unpack(texts as string[]);
}

export async function cover(item: MarketItem): Promise<string> {
  if (!item.hasCover) return "";
  return picture((await within(getDoc(part(item.id, "cover")), 20_000)).data()?.text);
}

export interface Draft {
  /** publish a new version of this one */
  item: MarketItem | null;
  type: MarketType;
  kind?: ProjectKind;
  theme?: CustomTheme;
  title: string;
  description: string;
  tags: string[];
  version: string;
  authorName: string;
  thumb: string;
  cover: string;
  files: number;
  bytes: number;
  /** { files }, { skill }, { theme }, { mod } or { addon } */
  value: unknown;
  /** a mod's or addon's contents, in words */
  includes?: string[];
}

const adminNow = () => {
  const u = auth.currentUser;
  return isAdmin(u ? { email: u.email ?? "", emailVerified: u.emailVerified } : null);
};

export async function publish(d: Draft): Promise<MarketItem> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error("Sign in to publish.");
  const admin = adminNow();
  const chunks = await pack(d.value);
  const ref = d.item ? doc(db, ITEMS, d.item.id) : doc(collection(db, ITEMS));
  // the same shape the rules check: four lowercase #rrggbb colours, 1 to 4 of them in use
  const clean = d.theme ? normalizeCustomTheme({ ...d.theme, id: d.theme.id?.startsWith("custom:") ? d.theme.id : "custom:publish" }) : null;
  const { stops, stopCount, shape, angle, saturation, intensity, base } = clean ?? ({} as CustomTheme);
  const fields = {
    type: d.type,
    ...(clean ? { theme: { stops, stopCount, shape, angle, saturation, intensity, base } } : {}),
    ...(d.kind ? { kind: d.kind } : {}),
    title: d.title,
    description: d.description,
    tags: d.tags,
    version: d.version,
    authorUid: user.uid,
    // the admin always publishes as Spark Studio
    authorName: admin ? OFFICIAL_NAME : d.authorName,
    ...(d.includes?.length ? { includes: d.includes.slice(0, 12).map((t) => t.slice(0, 60)) } : {}),
    ...(admin ? { official: true } : {}),
    // a new version has to be checked again
    ...(!admin && d.item ? { verified: false } : {}),
    thumb: d.thumb,
    hasCover: !!d.cover,
    files: d.files,
    bytes: d.bytes,
    chunks: chunks.length,
    updatedAt: serverTimestamp(),
  };
  const b = writeBatch(db);
  if (d.item) b.update(ref, fields);
  else b.set(ref, { ...fields, likes: 0, views: 0, downloads: 0, createdAt: serverTimestamp() });
  chunks.forEach((text, i) => b.set(part(ref.id, String(i)), { text }));
  for (let i = chunks.length; i < (d.item?.chunks ?? 0); i++) b.delete(part(ref.id, String(i)));
  if (d.cover) b.set(part(ref.id, "cover"), { text: d.cover });
  else if (d.item?.hasCover) b.delete(part(ref.id, "cover"));
  await within(b.commit(), 60_000);
  const now = Date.now();
  const old = d.item;
  return readItem(ref.id, { likes: old?.likes ?? 0, views: old?.views ?? 0, downloads: old?.downloads ?? 0, verified: admin ? !!old?.verified : false, ...fields, createdAt: { toMillis: () => old?.createdAt ?? now }, updatedAt: { toMillis: () => now } })!;
}

export async function unpublish(item: MarketItem): Promise<void> {
  await auth.authStateReady();
  const b = writeBatch(db);
  for (let i = 0; i < item.chunks; i++) b.delete(part(item.id, String(i)));
  if (item.hasCover) b.delete(part(item.id, "cover"));
  b.delete(doc(db, ITEMS, item.id));
  await within(b.commit(), 30_000);
}

/* ---------------- Marketplace 2.0: live counters, likes, comments, verification ---------------- */

/** the item as it changes (counters, verification); returns the unsubscribe */
export function watch(id: string, cb: (item: MarketItem | null) => void): () => void {
  return onSnapshot(
    doc(db, ITEMS, id),
    (snap) => cb(snap.exists() ? readItem(snap.id, snap.data()) : null),
    () => undefined
  );
}

export async function setVerified(item: MarketItem, on: boolean): Promise<void> {
  await auth.authStateReady();
  if (!adminNow()) throw new Error("Only Spark Studio's admin can verify.");
  await within(updateDoc(doc(db, ITEMS, item.id), { verified: on, verifiedAt: serverTimestamp() }), 20_000);
}

const markerOf = (id: string, kind: "likes" | "views" | "downloads", uid: string) => doc(db, ITEMS, id, kind, uid);

export async function liked(item: MarketItem): Promise<boolean> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) return false;
  return (await within(getDoc(markerOf(item.id, "likes", uid)), 15_000)).exists();
}

export async function like(item: MarketItem, on: boolean): Promise<void> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in to like things.");
  const b = writeBatch(db);
  if (on) b.set(markerOf(item.id, "likes", uid), { at: serverTimestamp() });
  else b.delete(markerOf(item.id, "likes", uid));
  b.update(doc(db, ITEMS, item.id), { likes: increment(on ? 1 : -1) });
  await within(b.commit(), 20_000);
}

/** a view or an install, counted once per person; quietly does nothing when it can't */
export async function countOnce(item: MarketItem, kind: "views" | "downloads"): Promise<void> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const seen = `spark.market.counted.${kind}.${item.id}`;
  if (localStorage.getItem(seen)) return;
  const m = markerOf(item.id, kind, uid);
  if ((await getDoc(m)).exists()) return void localStorage.setItem(seen, "1");
  const b = writeBatch(db);
  b.set(m, { at: serverTimestamp() });
  b.update(doc(db, ITEMS, item.id), { [kind]: increment(1) });
  await b.commit();
  localStorage.setItem(seen, "1");
}

export interface Comment {
  id: string;
  uid: string;
  name: string;
  text: string;
  official: boolean;
  createdAt: number;
}

export function watchComments(id: string, cb: (list: Comment[] | null, error?: string) => void): () => void {
  return onSnapshot(
    query(collection(db, ITEMS, id, "comments"), orderBy("createdAt", "desc"), limit(100)),
    (snap) =>
      cb(
        snap.docs.map((d) => {
          const x = d.data();
          return {
            id: d.id,
            uid: String(x.uid ?? ""),
            name: String(x.name ?? "Someone").slice(0, 40),
            text: String(x.text ?? "").slice(0, 1000),
            official: x.official === true,
            createdAt: typeof x.createdAt?.toMillis === "function" ? x.createdAt.toMillis() : Date.now(),
          };
        })
      ),
    (e) => cb(null, explain(e).message)
  );
}

export async function addComment(id: string, text: string, name: string): Promise<void> {
  await auth.authStateReady();
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in to comment.");
  const admin = adminNow();
  const b = writeBatch(db);
  b.set(doc(collection(db, ITEMS, id, "comments")), { uid, name: admin ? OFFICIAL_NAME : name.trim().slice(0, 40), text: text.trim().slice(0, 1000), official: admin, createdAt: serverTimestamp() });
  await within(b.commit(), 20_000);
}

export async function deleteComment(id: string, commentId: string): Promise<void> {
  const b = writeBatch(db);
  b.delete(doc(db, ITEMS, id, "comments", commentId));
  await within(b.commit(), 20_000);
}

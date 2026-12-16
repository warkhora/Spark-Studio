/* Who may verify Marketplace items and publish official Spark creations. firestore.rules checks
   the same address (with a verified email) on every write: this copy only decides what the app
   shows, so a changed client gains nothing. */

export const ADMIN_EMAIL = "joseffretland@gmail.com";
/** what official creations show instead of a person's name */
export const OFFICIAL_NAME = "Spark Studio";

export const isAdmin = (u: { email?: string; emailVerified?: boolean } | null | undefined): boolean => !!u && u.emailVerified === true && (u.email ?? "").toLowerCase() === ADMIN_EMAIL;

/** names nobody else may publish under */
export const reservedName = (name: string): boolean => /spark\s*studio/i.test(name) || /^\s*spark\s*$/i.test(name);

const LABEL: Record<string, string> = { theme: "Spark Theme", skill: "Spark Skill", mod: "Spark Mod", project: "Spark Project", addon: "Spark Addon" };
export const officialLabel = (type: string) => LABEL[type] ?? "Spark";

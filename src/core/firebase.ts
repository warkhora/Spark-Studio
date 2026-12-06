/* Firebase: accounts and cloud sync. Loaded only when someone signs in (see state/account.ts),
   so signed-out use never touches the network.

   These values identify the project; they aren't secrets. Access is decided by firestore.rules.
   Any of them can be overridden with VITE_FIREBASE_* in .env. */

import { initializeApp } from "firebase/app";
import { browserLocalPersistence, connectAuthEmulator, indexedDBLocalPersistence, initializeAuth } from "firebase/auth";
import { connectFirestoreEmulator, initializeFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyBf-o4abbvm2UVJgz-0dCbJUxUyo0IN84k",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "webify-ff374.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "webify-ff374",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "webify-ff374.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "574170989580",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:574170989580:web:e4fdfae4bfc84cde8d9a29",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-7NE26D3GHG",
};

/** VITE_FIREBASE_EMULATOR=1: use `firebase emulators:start` on this computer instead of the real project */
export const emulatorAuthUrl = import.meta.env.VITE_FIREBASE_EMULATOR ? "http://127.0.0.1:9099" : undefined;

const app = initializeApp(firebaseConfig);

/* No popup resolver here: it would load Google scripts into the app. The desktop app signs in
   through the system browser; a plain browser passes the resolver when it opens the popup. */
export const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });
/* In-memory cache: Spark's own localStorage is the offline copy. */
export const db = initializeFirestore(app, { ignoreUndefinedProperties: true });
export const storage = getStorage(app);

if (emulatorAuthUrl) {
  connectAuthEmulator(auth, emulatorAuthUrl, { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}

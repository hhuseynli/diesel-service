"use server";

import { redirect } from "next/navigation";
import { registerTablet, signInWithPassword, signInWithPin, signOut } from "@/lib/auth";
import { cookies } from "next/headers";
import {
  clearSessionCookie,
  getDeviceToken,
  SESSION_COOKIE,
  setDeviceCookie,
  setSessionCookie,
  withSessionActor,
} from "@/lib/auth/context";
import { safeReturnPath } from "@/lib/auth/return-path";
import { getDb } from "@/lib/db/client";

// Server actions for sign-in. Errors go back as a code in the URL; the page shows the
// translated text (messages/az.json, auth.errors).

const text = (form: FormData, name: string) => String(form.get(name) ?? "");

export async function signInAction(form: FormData) {
  const result = await signInWithPassword(getDb(), {
    phone: text(form, "phone"),
    password: text(form, "password"),
    totpCode: text(form, "totp") || undefined,
    // On a registered tablet the session is a tablet session, with its idle lock.
    deviceToken: await getDeviceToken(),
  });
  if (result.status !== "OK") redirect(`/giris?e=${result.status}`);
  await setSessionCookie(result.token);
  redirect("/");
}

export async function pinAction(form: FormData) {
  const deviceToken = await getDeviceToken();
  if (!deviceToken) redirect("/pin?e=UNKNOWN_DEVICE");
  const userId = text(form, "userId");
  const result = await signInWithPin(getDb(), { deviceToken, userId, pin: text(form, "pin") });
  // A wrong PIN stays on the same person's keypad (design 1.2).
  const who = /^[0-9a-f-]{36}$/.test(userId) ? `u=${userId}&` : "";
  if (result.status !== "OK") redirect(`/pin?${who}e=${result.status}`);
  await setSessionCookie(result.token);
  const next = safeReturnPath(text(form, "next"));
  // The same person returns to the screen they were on before the lock; anyone else
  // starts on the board, the tablet's home (design 1.4; plan 04d, D5).
  redirect(next && text(form, "nextUser") === userId ? next : "/isler");
}

export async function signOutAction() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token) await signOut(getDb(), token);
  await clearSessionCookie();
  redirect((await getDeviceToken()) ? "/pin" : "/giris");
}

/** Management registers the browser in use as the shared tablet. */
export async function registerTabletAction(form: FormData) {
  const token = await withSessionActor((tx) => registerTablet(tx, text(form, "name")));
  await setDeviceCookie(token);
  redirect("/");
}

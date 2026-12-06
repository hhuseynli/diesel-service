import { redirect } from "next/navigation";
import { requireSessionUser, withSessionActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";

/** Management's pay screens (plan 04b, U6): anyone else goes back to the home page. */
export async function requirePayAccess(): Promise<void> {
  await requireSessionUser();
  if (!(await withSessionActor((tx) => can(tx, "SET_PAY")))) redirect("/");
}

/** The workshop's own model pictures (plan 04e, V2): management only, like the pay screens. */
export async function requireModelImageAccess(): Promise<void> {
  await requireSessionUser();
  if (!(await withSessionActor((tx) => can(tx, "SET_MODEL_IMAGES")))) redirect("/");
}

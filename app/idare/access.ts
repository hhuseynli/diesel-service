import { redirect } from "next/navigation";
import { requireSessionUser, withSessionActor } from "@/lib/auth/context";
import { can } from "@/lib/permissions";

/** Management's pay screens (plan 04b, U6): anyone else goes back to the home page. */
export async function requirePayAccess(): Promise<void> {
  await requireSessionUser();
  if (!(await withSessionActor((tx) => can(tx, "SET_PAY")))) redirect("/");
}

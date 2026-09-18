"use server";

import { signIn, signOut } from "@/lib/auth";
import { redirect } from "next/navigation";

export async function login(formData: FormData) {
  const result = await signIn("credentials", {
    email: formData.get("email") as string,
    password: formData.get("password") as string,
    // Vide quand le compte n'a pas de second facteur ; api-auth l'ignore alors.
    code: (formData.get("code") as string | null) ?? "",
    redirect: false,
  });

  if (result?.error) {
    redirect("/login?error=invalid");
  }

  redirect("/docs");
}

export async function logout() {
  await signOut({ redirect: false });
  redirect("/login");
}

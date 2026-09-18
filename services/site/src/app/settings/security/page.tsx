import type { Metadata } from "next";
import { SecuritySettings } from "@/components/security/SecuritySettings";

export const metadata: Metadata = {
  title: "Security: Nidalheim",
  description: "Passkeys and two-factor authentication for your account.",
};

export default function SecurityPage() {
  return (
    <main className="relative min-h-screen px-6 pt-28 pb-20">
      <div className="mx-auto w-full max-w-[720px]">
        <SecuritySettings />
      </div>
    </main>
  );
}

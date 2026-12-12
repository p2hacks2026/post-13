import { Suspense } from "react";
import RemoteTerminal from "@/components/RemoteTerminal";

export default function Page() {
  return (
    <Suspense>
      <RemoteTerminal />
    </Suspense>
  );
}

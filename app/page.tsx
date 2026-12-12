import Terminal from "@/components/Terminal";

// /                        1 台で 2 人が交互に打つ(通信しない)
// /?room=NAME&agent=A      離れた相手と通信する(相手は agent=B で開く)
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { room, agent } = await searchParams;
  if (room === undefined && agent === undefined) return <Terminal remote={null} />;

  const me = typeof agent === "string" ? agent.toUpperCase() : "";
  if (typeof room !== "string" || !/^[\w-]{1,64}$/.test(room) || (me !== "A" && me !== "B")) {
    return <Terminal remote={null} configError="BAD ADDRESS. USE /?room=NAME&agent=A (OR agent=B)" />;
  }
  return <Terminal remote={{ room, me }} />;
}

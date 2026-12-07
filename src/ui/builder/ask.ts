import { useStore } from "@/state/store";

/** ask the agent to do something with this project */
export function askSpark(text: string) {
  const st = useStore.getState();
  const mode = st.sessions.find((s) => s.id === st.activeId)?.mode;
  if (mode !== "code" && mode !== "cowork") st.setMode("code");
  void st.send(text, []);
}

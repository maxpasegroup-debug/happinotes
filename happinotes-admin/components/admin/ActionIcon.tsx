const actionPaths = {
  key: "M15.5 3a5.5 5.5 0 0 0-5.1 7.5L3 18v3h3v-2h2v-2h2l3.5-3.4A5.5 5.5 0 1 0 15.5 3Z M17.5 6.5h.01",
  add: "M12 5v14 M5 12h14",
  logout: "M10 4H4v16h6 M9 12h12 M16 7l5 5-5 5",
  email: "M3 5h18v14H3z M3 6l9 7 9-7",
  preview: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  edit: "m15 5 4 4 M3 21l4.5-1 13-13a2.8 2.8 0 0 0-4-4l-13 13L3 21Z",
  delete: "M3 6h18 M9 6V3h6v3 M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14 M10 10v7 M14 10v7",
};

export default function ActionIcon({ name }: { name: keyof typeof actionPaths }) {
  return <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={actionPaths[name]} />
  </svg>;
}

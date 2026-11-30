// A toast stays 2.8 s after *each* show, even when the text repeats (exporting the same file twice):
// a timer keyed on the text would not restart, and the first timer would hide the second toast early.
export function toaster(set: (msg: string) => void, ms = 2800) {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (msg: string) => {
    clearTimeout(t);
    set(msg);
    if (msg) t = setTimeout(() => set(""), ms);
  };
}

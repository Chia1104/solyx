import { useMutation } from "@tanstack/react-query";

/** One mutation for every row of a section, so its rows wait for each other and share its error. */
export const useChange = () =>
  useMutation({ mutationFn: (change: () => Promise<void>) => change() });

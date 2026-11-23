import type { ReactNode } from "react";
import { openDialog } from "../store";
import { Modal } from "./ui";

export function SearchDialogFrame({ children }: { children: ReactNode }) {
  return <Modal onClose={() => openDialog(null)} className="search-dialog mt-[-20vh] w-[560px]">{children}</Modal>;
}

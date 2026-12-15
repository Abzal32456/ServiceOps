import { NotFoundView } from "@/components/not-found-view";

// Inside the app layout: a missing customer or work order keeps the header and the menu.
export default function AppNotFound() {
  return <NotFoundView />;
}

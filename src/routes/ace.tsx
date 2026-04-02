import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "./root";
import AceDashboardPage from "../pages/ace-dashboard";

export const aceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/ace",
  component: AceDashboardPage,
});

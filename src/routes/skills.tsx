import { createRoute } from "@tanstack/react-router";
import { rootRoute } from "./root";
import SkillsDashboardPage from "../pages/skills-dashboard";

export const skillsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/skills",
  component: SkillsDashboardPage,
});

import { getGithubUser } from "../handlers/github_handlers";

export async function getGitAuthor() {
  const user = await getGithubUser();
  const author = user
    ? {
        name: `[brain]`,
        email: user.email,
      }
    : {
        name: "[brain]",
        email: "git@#",
      };
  return author;
}

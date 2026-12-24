import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log("GITHUB_TOKEN is not set; skipping GitHub data fetch.");
  process.exit(0);
}

const config = JSON.parse(await readFile(path.join(root, "profile", "config.json"), "utf8"));
const query = `
  query Profile($login: String!, $from: DateTime!, $to: DateTime!, $cursor: String) {
    user(login: $login) {
      contributionsCollection(from: $from, to: $to) {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
            }
          }
        }
      }
      followers { totalCount }
      pullRequests(first: 1, states: [OPEN, CLOSED, MERGED]) { totalCount }
      issues(first: 1, states: [OPEN, CLOSED]) { totalCount }
      repositories(
        first: 100
        after: $cursor
        ownerAffiliations: OWNER
        privacy: PUBLIC
        orderBy: { field: PUSHED_AT, direction: DESC }
      ) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          name
          url
          description
          stargazerCount
          primaryLanguage { name color }
          languages(first: 100) {
            edges { size node { name color } }
          }
        }
      }
    }
  }
`;

async function request(cursor) {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "profile-cards-generator"
    },
    body: JSON.stringify({
      query,
      variables: {
        login: config.username,
        from: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString(),
        to: new Date().toISOString(),
        cursor
      }
    })
  });
  const result = await response.json();
  if (!response.ok || result.errors?.length) {
    throw new Error(`GitHub GraphQL request failed: ${JSON.stringify(result.errors ?? result)}`);
  }
  if (!result.data?.user) {
    throw new Error(`GitHub user "${config.username}" was not found or is not accessible.`);
  }
  return result.data.user;
}

const repositories = [];
let cursor = null;
let user;
do {
  user = await request(cursor);
  repositories.push(...user.repositories.nodes);
  cursor = user.repositories.pageInfo.hasNextPage ? user.repositories.pageInfo.endCursor : null;
} while (cursor);

const languageTotals = new Map();
for (const repository of repositories) {
  for (const { size, node } of repository.languages.edges) {
    const current = languageTotals.get(node.name) ?? { name: node.name, color: node.color, size: 0 };
    current.size += size;
    languageTotals.set(node.name, current);
  }
}

const contributions = user.contributionsCollection;
const output = {
  fetchedAt: new Date().toISOString(),
  username: config.username,
  stats: {
    commits: contributions.totalCommitContributions,
    pullRequests: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars: repositories.reduce((total, repository) => total + repository.stargazerCount, 0),
    repositories: user.repositories.totalCount,
    followers: user.followers.totalCount
  },
  calendar: {
    total: contributions.contributionCalendar.totalContributions,
    days: contributions.contributionCalendar.weeks.flatMap((week) => week.contributionDays)
  },
  languages: [...languageTotals.values()].sort((a, b) => b.size - a.size),
  repositories
};

const outputPath = path.join(root, "profile", "data", "github.json");
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
console.log(`Saved public GitHub data to ${path.relative(root, outputPath)}.`);

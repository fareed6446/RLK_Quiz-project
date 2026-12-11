# RLK Quiz — VPS deployment (next to RLKG PMS)

| | RLKG PMS (existing) | RLK Quiz (this project) |
|---|---|---|
| Folder | `/root/app` | `/root/quiz` |
| Docker project | `app` | `quiz` |
| Local port | `127.0.0.1:8080` | `127.0.0.1:3001` |
| Address | `https://31-97-44-171.sslip.io` | `https://quiz.31-97-44-171.sslip.io` |
| Data | Postgres volume | `/root/quiz/server/data/quizora.json` + `/root/quiz/server/uploads/` |

Both apps sit behind the same Caddy. No new firewall ports are needed (80/443 are already open).

Code is deployed from the GitHub branch **`vps-deploy`** of `fareed6446/RLK_Quiz-project`.

## 1. Give the VPS read-only access to the repository (one time)
GitHub allows a deploy key in one repository only, so the quiz needs its own key (separate from PMS).
```
ssh-keygen -t ed25519 -C "vps-quiz" -f ~/.ssh/quiz_deploy -N ""
cat ~/.ssh/quiz_deploy.pub
```
GitHub > RLK_Quiz-project > Settings > Deploy keys > Add deploy key. Title "VPS", paste the key, leave write access unticked.
```
printf "\nHost github-quiz\n  HostName github.com\n  User git\n  IdentityFile ~/.ssh/quiz_deploy\n  IdentitiesOnly yes\n" >> ~/.ssh/config
ssh -T git@github-quiz       # expect: "Hi fareed6446/RLK_Quiz-project! You've successfully authenticated"
```

## 2. Download the code
```
ss -tulpn | grep 3001        # must print nothing (port free)
git clone -b vps-deploy git@github-quiz:fareed6446/RLK_Quiz-project.git /root/quiz
cd /root/quiz && git branch  # shows: * vps-deploy
```

## 3. Settings file
```
cd /root/quiz
cp .env.docker.example .env
openssl rand -hex 32         # copy the output into SECRET_KEY
nano .env                    # fill SECRET_KEY, GEMINI_API_KEY, SMTP_USER, SMTP_PASS, MAIL_FROM
chmod 600 .env
```

## 4. Build and start
```
cd /root/quiz
docker compose up -d --build
docker compose ps            # quizora -> running (healthy) after ~30 s
curl -s http://127.0.0.1:3001/api/health
```

## 5. Create the first admin (server only — there is no sign-up page)
```
cd /root/quiz
docker compose exec quizora node server/create-admin.js create "Full Name" admin@rlmc.edu.pk "StrongPassword123"
```
Other commands: `reset email "NewPassword"`, `list`, `remove email`.

## 6. HTTPS through Caddy
```
nano /etc/caddy/Caddyfile
```
Keep the existing PMS block and ADD this block below it:
```
quiz.31-97-44-171.sslip.io {
    reverse_proxy 127.0.0.1:3001
}
```
```
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```
Open `https://quiz.31-97-44-171.sslip.io` and sign in.

## 7. Confirm PMS is untouched
```
docker compose -f /root/app/docker-compose.yml ps
ss -tulpn | grep -E '3001|8080'   # both must show 127.0.0.1 only
```

## Updating later
Push new code to the `vps-deploy` branch, then on the VPS:
```
cd /root/quiz
git pull origin vps-deploy
docker compose up -d --build
```
`.env`, `server/data` and `server/uploads` are not in Git, so settings and data are kept.

## Useful commands
```
docker compose logs -f quizora        # live logs
docker compose restart quizora        # restart
ls -lh server/data/quizora.json       # data file size
```

## Capacity, logs and safe updates

- Designed and load-tested for **500 students starting at the same moment** (all 500 completed, no failures).
- Settings in `.env` (all optional, see `.env.docker.example`): `CODE_LIMIT_PER_IP`, `CODE_LIMIT_PER_ROLL`,
  `CODE_LIMIT_PER_EMAIL`, `SMTP_MAX_CONNECTIONS`, `MARKING_CONCURRENCY`, `MARKING_WAIT_SECONDS`, `MAX_EXAM_RELOADS`.
  After changing `.env`: `docker compose up -d` (only when no exam is running).
- Activity log (survives rebuilds): `tail -100 /root/quiz/server/data/app.log`
  Useful filters: `grep CODE_REFUSED`, `grep EMAIL_FAILED`, `grep EXAM_RESUMED`, `grep MARKING`.
- Update / restart only when no exam is live. On restart the app saves its data first (up to 15 s).
- Optional, recommended: compress responses in Caddy. In `/etc/caddy/Caddyfile` change the quiz block to
  ```
  quiz.31-97-44-171.sslip.io {
      encode zstd gzip
      reverse_proxy 127.0.0.1:3001
  }
  ```
  then `caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy` (reload is graceful; PMS keeps running).

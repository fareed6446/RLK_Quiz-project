# RLK Quiz — VPS deployment (next to RLKG PMS)

| | RLKG PMS (existing) | RLK Quiz (this project) |
|---|---|---|
| Folder | `/root/app` | `/root/quiz` |
| Docker project | `app` | `quiz` |
| Local port | `127.0.0.1:8080` | `127.0.0.1:3001` |
| Address | `https://31-97-44-171.sslip.io` | `https://quiz.31-97-44-171.sslip.io` |
| Data | Postgres volume | `/root/quiz/server/data/quizora.json` + `/root/quiz/server/uploads/` |

Both apps sit behind the same Caddy. No new firewall ports are needed (80/443 are already open).

## 1. Copy the project to the VPS (from your PC, PowerShell)
```
scp RLK_Quiz_updated.zip root@31.97.44.171:/root/
```

## 2. Unpack on the VPS
```
ssh root@31.97.44.171
apt install -y unzip
cd /root && unzip -o RLK_Quiz_updated.zip -d /root && mv /root/RLK_Quiz-project-main /root/quiz
ss -tulpn | grep 3001        # must print nothing (port free)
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
Copy the new ZIP, then:
```
cd /root && unzip -o RLK_Quiz_updated.zip -d /tmp/quiz-new && cp -r /tmp/quiz-new/RLK_Quiz-project-main/. /root/quiz/ && rm -rf /tmp/quiz-new
cd /root/quiz && docker compose up -d --build
```
`.env`, `server/data` and `server/uploads` are not in the ZIP, so settings and data are kept.

## Useful commands
```
docker compose logs -f quizora        # live logs
docker compose restart quizora        # restart
ls -lh server/data/quizora.json       # data file size
```

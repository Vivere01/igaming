# Saque no Tempo - Crash Game

Jogo de crash com Vercel Serverless + Neon DB.

## Arquitetura

```
Frontend (Vercel estático)
    ↓ HTTPS polling (50ms)
API Routes (Vercel Serverless Functions)
    ↓ PostgreSQL
Neon DB
```

## Deploy

### 1. Neon DB
- Criar conta em neon.tech
- Criar database
- Copiar connection string

### 2. Vercel
- Conectar repositório GitHub
- Configurar variáveis de ambiente:
  - `DATABASE_URL` (connection string do Neon)
  - `JWT_SECRET` (senha secreta)
- Deploy automático

### 3. Variáveis de ambiente na Vercel
Settings → Environment Variables:
```
DATABASE_URL=postgresql://...
JWT_SECRET=sua-senha-secreta
```

## Estrutura

```
igaming/
├── api/                    ← Vercel Serverless Functions
│   ├── auth/
│   │   ├── cadastro.js     ← POST /api/auth/cadastro
│   │   └── login.js        ← POST /api/auth/login
│   ├── saldo.js            ← GET /api/saldo
│   └── rodada/
│       ├── iniciar.js      ← POST /api/rodada/iniciar
│       ├── status.js       ← GET /api/rodada/status?id=xxx
│       └── sacar.js        ← POST /api/rodada/sacar
├── lib/                    ← Helpers compartilhados
│   ├── db.js               ← Conexão Neon DB
│   ├── auth.js             ← JWT
│   └── crash.js            ← Lógica do crash
├── frontend/               ← Tela do jogador
│   ├── index.html
│   ├── css/style.css
│   └── js/game.js
├── admin/                  ← Painel admin
│   └── index.html
├── vercel.json             ← Config Vercel
├── package.json
└── .env                    ← Variáveis locais
```

## API

| Método | Rota | Descrição |
|--------|------|-----------|
| POST | /api/auth/cadastro | Criar conta |
| POST | /api/auth/login | Entrar |
| GET | /api/saldo | Ver saldo |
| POST | /api/rodada/iniciar | Iniciar rodada |
| GET | /api/rodada/status | Status do multiplicador |
| POST | /api/rodada/sacar | Sacar ganho |

## Rodar localmente

```bash
npm install
# Configurar .env com DATABASE_URL do Neon
# Usar vercel dev para rodar API + frontend
npx vercel dev
```


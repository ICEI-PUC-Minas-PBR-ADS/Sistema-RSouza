# RSouza — Campanhas e relacionamento com garagens de ônibus

`Análise e Desenvolvimento de Sistemas - Puc Barreiro`

`Trabalho Interdisciplinar: Aplicações para Processos de Negócios`

`2/2026`

Aplicação acadêmica da A R Souza Auto Peças com React, Node.js/Express e MariaDB. O repositório também mantém ferramentas SQLite para testes e backups legados.

Envios reais pelo WhatsApp dependem da configuração da Evolution API, da instância conectada e da autorização dos destinatários.

## Integrantes

* Arthur Vertelo Andrade
* Augusto de Souza Goncalves
* Gustavo Daniel Vieira Pinheiro
* Hanna Haika Carvalho Silveira
* Laura Rodrigues Borsagli
* Michele Fortunato Lima

## Orientador

* Gleisson Albergaria Amaral

## Preparar o ambiente após clonar

Requisitos: **Node.js 22.13 ou superior**, **MariaDB 10.4 ou superior** e npm. O usuário MySQL/MariaDB usado no setup precisa poder criar bancos, tabelas, rotinas e triggers.

Na raiz do repositório, copie `.env.example` para `.env` e preencha `DB_HOST`, `DB_PORT`, `DB_USER` e `DB_PASSWORD`. `DB_NAME` define o nome do banco do sistema (padrão: `rsouza_app`).

No PowerShell:

```powershell
Copy-Item .env.example .env
npm ci
npm run db:setup
```

O setup cria o banco configurado se estiver ausente e monta o schema vazio. Se encontrar um banco parcialmente preenchido, para sem alterá-lo. Ele não restaura dados de outro ambiente.

### Evolution API (opcional)

Para preparar também o banco da Evolution API, configure `Evolution-API/.env` a partir do exemplo. Use `DATABASE_PROVIDER=mysql` e preencha `DATABASE_CONNECTION_URI` com o usuário, senha, host, porta e nome do banco da API.

```powershell
Copy-Item Evolution-API\.env.example Evolution-API\.env
npm ci --prefix Evolution-API
npm run db:setup:all
```

O comando combinado prepara os dois bancos. Também é possível executar `npm run db:setup` na pasta `Evolution-API` para preparar somente o banco da API. As credenciais de `.env` são locais; nunca as publique.

## Iniciar o sistema

Depois do setup:

```sh
npm run server
```

Em outro terminal:

```sh
npm run dev
```

Acesse **http://127.0.0.1:5173**. Login local demonstrativo: **admin / Demo@2026!**.

### Versão compilada

Copie `.env.example` para `.env`; defina `ADMIN_PASSWORD` e `SESSION_SECRET` próprios. Um segredo pode ser gerado com `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

```sh
npm run build
npm start
```

Acesse **http://127.0.0.1:3001**. `PORT`, `DB_NAME`, `ADMIN_USER`, `COMPANY_NAME` e `COOKIE_SECURE` são configuráveis. O servidor escuta em `127.0.0.1`. `COOKIE_SECURE=true` exige HTTPS; deixe `false` na apresentação local HTTP. Arquivos `.env`, bancos e backups locais não devem ser publicados.

# Documentação

Prints inclusos na pasta docs/evidencias no repositório.

# Código

<li><a href="/codigo-fonte"> Incluso na pasta codigo-fonte no repositório. </a></li>

# Apresentação

<li><a href="https://canva.link/kfkfd8cetjdb6rr"> Apresentação da solução</a></li>


## Histórico de versões

* 0.1.1
    * CHANGE: Atualização das documentações. Código permaneceu inalterado.
* 0.1.0
    * Implementação da funcionalidade X pertencente ao processo P.
* 0.0.1
    * Trabalhando na modelagem do processo de negócio.

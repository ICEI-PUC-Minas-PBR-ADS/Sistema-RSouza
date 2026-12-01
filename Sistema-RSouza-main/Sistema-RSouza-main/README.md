# RSouza — Campanhas e relacionamento com garagens de ônibus

`Análise e Desenvolvimento de Sistemas - Puc Barreiro`

`Trabalho Interdisciplinar: Aplicações para Processos de Negócios`

`2/2026`

Aplicação acadêmica da A R Souza Auto Peças com React + CSS, Node.js/Express e SQLite, refatorada conforme o dicionário de dados e o texto do Modelo Descritivo fornecidos em 01/11/2026, com as conciliações expressamente aprovadas. A imagem do MER ainda não foi disponibilizada; o diagrama abaixo representa a implementação do texto fornecido.

WhatsApp demonstrativo: não há integração com a Meta nem disparo real. RECEBE.status_envio = Enviado significa exclusivamente simulado, como indicado nas telas. Publicações, interações e visualizações são demonstrativas. Visualização e atendimento são registrados manualmente, nunca inferidos automaticamente. O botão WhatsApp apenas prepara um texto; não envie mensagens aos números fictícios.

## Integrantes

* Arthur Vertelo Andrade
* Augusto de Souza Goncalves
* Gustavo Daniel Vieira Pinheiro
* Hanna Haika Carvalho Silveira
* Laura Rodrigues Borsagli
* Michele Fortunato Lima

## Orientador

* Gleisson Albergaria Amaral

## Instruções de utilização

Requisito: **Node.js 22.13 ou superior**, com `node:sqlite` nativo. Também compatível com Node 26.

```sh
npm ci
npm run server
```

Em outro terminal:

```sh
npm run dev
```

Acesse **http://127.0.0.1:5173**. Credenciais exclusivamente demonstrativas de desenvolvimento: **admin / Demo@2026!**.

Na primeira execução, o SQLite é criado em `data/rsouza.sqlite` com empresas, CNPJs com dígitos verificadores válidos, telefones, gastos e funcionários **todos fictícios**, além de canais, uma campanha e uma peça. CNPJ válido sintaticamente não significa empresa real. Os e-mails usam `example.invalid`.

### Versão compilada

Copie `.env.example` para `.env`; defina `ADMIN_PASSWORD` e `SESSION_SECRET` próprios. Um segredo pode ser gerado com `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

```sh
npm run build
npm start
```

Acesse **http://127.0.0.1:3001**. `PORT`, `DATABASE_PATH`, `ADMIN_USER`, `COMPANY_NAME` e `COOKIE_SECURE` são configuráveis. O servidor escuta em `127.0.0.1`. `COOKIE_SECURE=true` exige HTTPS; deixe `false` na apresentação local HTTP. `.env`, bancos e backups em `data/` não são versionados. Implantação pública e integração comercial não fazem parte da entrega.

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

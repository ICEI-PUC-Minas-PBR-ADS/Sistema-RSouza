# Correções MariaDB — RSouza Auto Peças

## Escopo e proteção

Estas migrations são revisadas para MariaDB 10.4.32 e para o banco isolado:

`bd_rsouza_autopecas_staging_20261127_105518_974`

Não execute estas migrations no banco principal nem no staging antigo
`bd_rsouza_autopecas_staging`. Cada arquivo confere `DATABASE()` e aborta com
`SIGNAL` se a conexão não estiver no staging autorizado. Não remova a proteção
nem adicione um `USE` que troque silenciosamente o banco selecionado.

Como o cliente MariaDB pode continuar a processar comandos após um erro, carregue
cada arquivo com `SOURCE` e `--abort-source-on-error`. Antes de cada migration,
confirme que o comando abaixo imprime exatamente o nome autorizado:

```text
mysql --database=bd_rsouza_autopecas_staging_20261127_105518_974 --execute="SELECT DATABASE()"
```

Execute uma migration por vez e só prossiga após verificar seu resultado:

```text
mysql --database=bd_rsouza_autopecas_staging_20261127_105518_974 --abort-source-on-error --execute="SOURCE database/migrations/fix_01_total_gasto_check.sql"
mysql --database=bd_rsouza_autopecas_staging_20261127_105518_974 --abort-source-on-error --execute="SOURCE database/migrations/fix_02_funcionario_triggers.sql"
mysql --database=bd_rsouza_autopecas_staging_20261127_105518_974 --abort-source-on-error --execute="SOURCE database/migrations/fix_03_cleanup_check_constraints.sql"
```

Se qualquer migration ou validação falhar, pare e registre o erro; não execute as
seguintes nem tente restaurar ou alterar o banco principal.

## Ordem e comportamento

1. `fix_01_total_gasto_check.sql` valida a tabela e a coluna `cliente.total_gasto`
   como `DECIMAL(10,2)`. Se a constraint já existe com a expressão correta, não
   altera nada. Se estiver ausente, cria-a. Se existir com outra expressão ou
   estiver ambígua, aborta sem removê-la.
2. `fix_02_funcionario_triggers.sql` exige as tabelas e as duas CHECK constraints
   de funcionário e valida previamente se os nomes dos triggers existentes
   pertencem às tabelas/eventos esperados. Depois, substitui os cinco triggers
   pelas definições revisadas, corrigindo também triggers antigos que validavam
   o subtipo antes da ordem possível de inserção. A regra de ciclo falha fechada
   se encontrar uma cadeia inválida ou não validável.
3. `fix_03_cleanup_check_constraints.sql` é uma auditoria somente de leitura.
   O dump de referência contém as CHECK constraints esperadas uma vez cada; por
   isso nenhuma constraint válida é removida automaticamente. Se houver
   expressões duplicadas, a consulta as lista para revisão específica.

As migrations não criam nem removem tabelas, FKs, procedures ou CHECKs existentes
fora da exceção explícita de adicionar `chk_cliente_total_gasto` quando ausente.

## Consultas de revisão

### CHECK de `total_gasto`

```sql
SELECT tc.TABLE_NAME, tc.CONSTRAINT_NAME, cc.CHECK_CLAUSE
FROM information_schema.TABLE_CONSTRAINTS AS tc
JOIN information_schema.CHECK_CONSTRAINTS AS cc
  ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
 AND cc.TABLE_NAME = tc.TABLE_NAME
 AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
WHERE tc.TABLE_SCHEMA = DATABASE()
  AND tc.TABLE_NAME = 'cliente'
  AND tc.CONSTRAINT_NAME = 'chk_cliente_total_gasto'
  AND tc.CONSTRAINT_TYPE = 'CHECK';
```

Esperado: uma linha com limite de `0` a `99999999.99`.

### CHECKs e triggers de funcionário

```sql
SELECT tc.TABLE_NAME, tc.CONSTRAINT_NAME, cc.CHECK_CLAUSE
FROM information_schema.TABLE_CONSTRAINTS AS tc
JOIN information_schema.CHECK_CONSTRAINTS AS cc
  ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
 AND cc.TABLE_NAME = tc.TABLE_NAME
 AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
WHERE tc.TABLE_SCHEMA = DATABASE()
  AND tc.TABLE_NAME = 'funcionario'
  AND tc.CONSTRAINT_TYPE = 'CHECK'
ORDER BY tc.CONSTRAINT_NAME;

SELECT TRIGGER_NAME, EVENT_OBJECT_TABLE, ACTION_TIMING,
       EVENT_MANIPULATION, ACTION_STATEMENT
FROM information_schema.TRIGGERS
WHERE TRIGGER_SCHEMA = DATABASE()
  AND TRIGGER_NAME IN (
    'trg_funcionario_bi_especializacao',
    'trg_funcionario_bu_especializacao',
    'trg_responsavel_bi_especializacao',
    'trg_atendente_bi_especializacao',
    'trg_responsavel_bu_sem_ciclo'
  )
ORDER BY TRIGGER_NAME;
```

Esperado: duas CHECKs e cinco triggers, com os eventos/tabelas declarados nos
nomes e no script 2.

### Chaves estrangeiras e órfãos

```sql
SELECT TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME,
       REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_SCHEMA = DATABASE()
  AND REFERENCED_TABLE_NAME IS NOT NULL
ORDER BY TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME;

SELECT COUNT(*) AS funcionarios_sem_subtipo
FROM funcionario AS f
LEFT JOIN responsavel_divulgacao AS r
  ON r.ID_RESPONSAVEL = f.ID_FUNCIONARIO
LEFT JOIN atendente_whatsapp AS a
  ON a.ID_ATENDENTE = f.ID_FUNCIONARIO
WHERE (r.ID_RESPONSAVEL IS NULL AND a.ID_ATENDENTE IS NULL)
   OR (r.ID_RESPONSAVEL IS NOT NULL AND a.ID_ATENDENTE IS NOT NULL)
   OR (f.especializacao = 'RESPONSAVEL_DIVULGACAO' AND r.ID_RESPONSAVEL IS NULL)
   OR (f.especializacao = 'ATENDENTE_WHATSAPP' AND a.ID_ATENDENTE IS NULL);
```

## Casos funcionais preparados — não executados

Execute os casos abaixo somente após revisar e autorizar os testes. Faça tudo na
mesma sessão conectada ao staging autorizado; confirme `SELECT DATABASE()` antes
de iniciar. Use uma sessão sem gravações concorrentes. Os casos de inserção
válida ficam em uma transação que termina em `ROLLBACK`. Cada comando marcado
**deve falhar** é uma verificação negativa: confirme o erro esperado e continue
manualmente; não use `--abort-source-on-error` para esses casos.

### CHECK de `cliente.total_gasto`

Confirme que os CNPJs e e-mails de teste estão livres antes de inserir:

```sql
SELECT CNPJ, email
FROM cliente
WHERE CNPJ IN ('99999999999991', '99999999999992', '99999999999993')
   OR email IN ('migration-test-1@example.invalid',
                'migration-test-2@example.invalid',
                'migration-test-3@example.invalid');
```

Esperado: nenhuma linha. Em seguida, na mesma sessão:

```sql
START TRANSACTION;

-- Valores válidos nos limites inferior e superior.
INSERT INTO cliente (CNPJ, razao_social, email, total_gasto)
VALUES ('99999999999991', 'Teste migration limite inferior',
        'migration-test-1@example.invalid', 0.00),
       ('99999999999992', 'Teste migration limite superior',
        'migration-test-2@example.invalid', 99999999.99);

-- Execute cada INSERT separadamente; cada um deve ser rejeitado.
INSERT INTO cliente (CNPJ, razao_social, email, total_gasto)
VALUES ('99999999999993', 'Teste migration abaixo do limite',
        'migration-test-3@example.invalid', -0.01);

ROLLBACK;
```

`DECIMAL(10,2)` já limita o valor máximo armazenável a `99999999.99`; portanto,
não há um valor maior representável que permita isolar o limite superior do
CHECK em um teste de dados. Confirme o limite superior na expressão efetivamente
armazenada pela consulta de metadados acima e teste a aceitação do valor máximo
representável no INSERT válido.

### Triggers e CHECKs de funcionário

Obtenha identificadores livres e abra uma transação na mesma sessão:

```sql
SELECT GREATEST(
    COALESCE((SELECT MAX(ID_FUNCIONARIO) FROM funcionario), 0),
    COALESCE((SELECT MAX(ID_RESPONSAVEL) FROM responsavel_divulgacao), 0),
    COALESCE((SELECT MAX(ID_ATENDENTE) FROM atendente_whatsapp), 0)
) + 100 INTO @test_id;

START TRANSACTION;

-- Inserções válidas: trigger de funcionário, CHECK exclusiva e triggers
-- BEFORE INSERT dos dois subtipos devem aceitar a especialização coerente.
INSERT INTO funcionario
    (ID_FUNCIONARIO, nome, especializacao, ID_RESPONSAVEL, ID_ATENDENTE)
VALUES
    (@test_id,     'Teste responsavel A', 'RESPONSAVEL_DIVULGACAO', @test_id,     NULL),
    (@test_id + 1, 'Teste responsavel B', 'RESPONSAVEL_DIVULGACAO', @test_id + 1, NULL),
    (@test_id + 2, 'Teste atendente',     'ATENDENTE_WHATSAPP',     NULL,         @test_id + 2);

INSERT INTO responsavel_divulgacao (ID_RESPONSAVEL, ID_SUPERVISOR, nome)
VALUES (@test_id, NULL, 'Teste responsavel A'),
       (@test_id + 1, @test_id, 'Teste responsavel B');

INSERT INTO atendente_whatsapp (ID_ATENDENTE, nome)
VALUES (@test_id + 2, 'Teste atendente');
```

Com as linhas de teste presentes, execute cada instrução abaixo separadamente e
confirme que ela falha:

```sql
-- trg_funcionario_bi_especializacao / CHECK: IDs de subtipo incompatíveis.
INSERT INTO funcionario
    (ID_FUNCIONARIO, nome, especializacao, ID_RESPONSAVEL, ID_ATENDENTE)
VALUES (@test_id + 3, 'Teste especializacao invalida',
        'RESPONSAVEL_DIVULGACAO', NULL, @test_id + 3);

-- trg_funcionario_bu_especializacao: especialização imutável.
UPDATE funcionario
SET especializacao = 'ATENDENTE_WHATSAPP'
WHERE ID_FUNCIONARIO = @test_id;

-- trg_funcionario_bu_especializacao: ID_FUNCIONARIO imutável.
UPDATE funcionario
SET ID_FUNCIONARIO = @test_id + 10
WHERE ID_FUNCIONARIO = @test_id;

-- trg_responsavel_bi_especializacao: funcionário atendente não é responsável.
INSERT INTO responsavel_divulgacao (ID_RESPONSAVEL, ID_SUPERVISOR, nome)
VALUES (@test_id + 2, NULL, 'Teste subtipo incompativel');

-- trg_atendente_bi_especializacao: funcionário responsável não é atendente.
INSERT INTO atendente_whatsapp (ID_ATENDENTE, nome)
VALUES (@test_id, 'Teste subtipo incompativel');

-- trg_responsavel_bu_sem_ciclo: A -> B quando B já supervisiona A.
UPDATE responsavel_divulgacao
SET ID_SUPERVISOR = @test_id + 1
WHERE ID_RESPONSAVEL = @test_id;

-- FK de supervisor: ID inexistente; a validação de ciclo deve deixar passar
-- a cadeia ausente e a FK deve rejeitar a referência.
UPDATE responsavel_divulgacao
SET ID_SUPERVISOR = @test_id + 99
WHERE ID_RESPONSAVEL = @test_id;
```

Finalize com `ROLLBACK` e confirme que não restaram os IDs de teste. Se algum
caso negativo for aceito, pare a validação e registre o resultado antes de
qualquer alteração:

```sql
ROLLBACK;

SELECT COUNT(*) AS funcionarios_de_teste
FROM funcionario
WHERE ID_FUNCIONARIO BETWEEN @test_id AND @test_id + 3;
```

Esperado após o `ROLLBACK`: `funcionarios_de_teste = 0`.

### Reexecução idempotente

Após a execução autorizada e validação dos resultados, reexecute, uma por vez,
os mesmos três comandos `SOURCE` do início deste documento, sempre verificando
`SELECT DATABASE()` antes de cada um. Resultado esperado: `fix_01` preserva o
CHECK correto, `fix_02` substitui as cinco definições sem criar duplicidades e
`fix_03` apenas lista a auditoria; qualquer erro interrompe a sequência.

## Estado da revisão

O dump de referência mostra `chk_cliente_total_gasto`, as duas CHECKs de
`funcionario` e as cinco triggers esperadas. As verificações funcionais e a
execução das migrations ainda dependem de autorização para testes; não foram
executadas durante a revisão dos arquivos.

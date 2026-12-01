# Correção em lote das migrações Evolution API para MariaDB 10.4
# Execute este arquivo na raiz do projeto Evolution-API.
# O script cria backups antes de alterar qualquer migration.sql.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$sourceRoot = Join-Path $root 'prisma\mysql-migrations'
$targetRoot = Join-Path $root 'prisma\migrations'

if (!(Test-Path $sourceRoot)) {
    throw "Pasta não encontrada: $sourceRoot. Coloque este script na raiz do projeto."
}
if (!(Test-Path $targetRoot)) {
    throw "Pasta não encontrada: $targetRoot. Não foi feita nenhuma alteração."
}

$files = Get-ChildItem $sourceRoot -Recurse -Filter 'migration.sql'
if ($files.Count -ne 18) {
    throw "Esperava 18 arquivos migration.sql, encontrei $($files.Count). Nenhuma alteração foi feita."
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$pending = @()
$totalTimestampFixes = 0
$totalRenameFixes = 0
$thirdMigrationDropFixes = 0

$timestampPattern = '(?i)(`updatedAt`\s+TIMESTAMP\s+NOT\s+NULL)(?!\s+DEFAULT)'

foreach ($file in $files) {
    $content = [System.IO.File]::ReadAllText($file.FullName)
    $timestampMatches = [regex]::Matches($content, $timestampPattern).Count
    $totalTimestampFixes += $timestampMatches
    $content = [regex]::Replace($content, $timestampPattern, '$1 DEFAULT CURRENT_TIMESTAMP')

    if ($file.Directory.Name -eq '20240814173138_add_ignore_jids_chatwoot') {
        $dropPattern = '(?m)^[ \t]*DROP INDEX `Label_labelId_key` ON `Label`;[ \t]*\r?\n'
        $dropMatches = [regex]::Matches($content, $dropPattern).Count
        $thirdMigrationDropFixes += $dropMatches
        $content = [regex]::Replace($content, $dropPattern, '')
    }

    if ($file.Directory.Name -eq '20241108101333_fix_message_status_as_string') {
        $replacements = @(
            @{
                Old = 'ALTER TABLE `Chat` RENAME INDEX `Chat_instanceId_fkey` TO `Chat_instanceId_idx`;'
                New = 'ALTER TABLE `Chat` ADD INDEX `Chat_instanceId_idx` (`instanceId`);' + [Environment]::NewLine +
                      'ALTER TABLE `Chat` DROP INDEX `Chat_instanceId_fkey`;'
            },
            @{
                Old = 'ALTER TABLE `Contact` RENAME INDEX `Contact_instanceId_fkey` TO `Contact_instanceId_idx`;'
                New = 'ALTER TABLE `Contact` ADD INDEX `Contact_instanceId_idx` (`instanceId`);' + [Environment]::NewLine +
                      'ALTER TABLE `Contact` DROP INDEX `Contact_instanceId_fkey`;'
            },
            @{
                Old = 'ALTER TABLE `Message` RENAME INDEX `Message_instanceId_fkey` TO `Message_instanceId_idx`;'
                New = 'ALTER TABLE `Message` ADD INDEX `Message_instanceId_idx` (`instanceId`);' + [Environment]::NewLine +
                      'ALTER TABLE `Message` DROP INDEX `Message_instanceId_fkey`;'
            },
            @{
                Old = 'ALTER TABLE `MessageUpdate` RENAME INDEX `MessageUpdate_instanceId_fkey` TO `MessageUpdate_instanceId_idx`;'
                New = 'ALTER TABLE `MessageUpdate` ADD INDEX `MessageUpdate_instanceId_idx` (`instanceId`);' + [Environment]::NewLine +
                      'ALTER TABLE `MessageUpdate` DROP INDEX `MessageUpdate_instanceId_fkey`;'
            },
            @{
                Old = 'ALTER TABLE `MessageUpdate` RENAME INDEX `MessageUpdate_messageId_fkey` TO `MessageUpdate_messageId_idx`;'
                New = 'ALTER TABLE `MessageUpdate` ADD INDEX `MessageUpdate_messageId_idx` (`messageId`);' + [Environment]::NewLine +
                      'ALTER TABLE `MessageUpdate` DROP INDEX `MessageUpdate_messageId_fkey`;'
            }
        )

        foreach ($item in $replacements) {
            $count = ([regex]::Matches($content, [regex]::Escape($item.Old))).Count
            if ($count -ne 1) {
                throw "Esperava encontrar exatamente uma ocorrência de: $($item.Old). Nenhuma alteração foi gravada."
            }
            $content = $content.Replace($item.Old, $item.New)
            $totalRenameFixes++
        }
    }

    $pending += [pscustomobject]@{
        Path = $file.FullName
        Content = $content
    }
}

if ($totalTimestampFixes -ne 192) {
    throw "Esperava corrigir 192 ocorrências de updatedAt sem DEFAULT, encontrei $totalTimestampFixes. Nenhuma alteração foi gravada."
}
if ($thirdMigrationDropFixes -ne 1) {
    throw "Esperava encontrar o DROP INDEX já executado parcialmente na migração 3, encontrei $thirdMigrationDropFixes. Nenhuma alteração foi gravada."
}
if ($totalRenameFixes -ne 5) {
    throw "Esperava corrigir 5 RENAME INDEX incompatíveis, encontrei $totalRenameFixes. Nenhuma alteração foi gravada."
}

# Backups fora das pastas de migração para não serem interpretados pelo Prisma.
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$backupRoot = Join-Path $root "backup_migracoes_antes_correcao_$stamp"
New-Item -ItemType Directory -Path $backupRoot | Out-Null
Copy-Item $sourceRoot (Join-Path $backupRoot 'mysql-migrations') -Recurse
Copy-Item $targetRoot (Join-Path $backupRoot 'migrations') -Recurse

# Grava as 18 migrações corrigidas na pasta oficial de origem.
foreach ($item in $pending) {
    [System.IO.File]::WriteAllText($item.Path, $item.Content, $utf8NoBom)
}

# Atualiza a cópia que o comando db:deploy usa.
foreach ($folder in Get-ChildItem $sourceRoot -Directory) {
    $destination = Join-Path $targetRoot $folder.Name
    if (!(Test-Path $destination)) {
        New-Item -ItemType Directory -Path $destination | Out-Null
    }
    Copy-Item (Join-Path $folder.FullName '*') $destination -Recurse -Force
}

# Verificação final das duas árvores.
$remainingTimestampIssues = 0
$remainingRenameIndex = 0
foreach ($base in @($sourceRoot, $targetRoot)) {
    foreach ($f in Get-ChildItem $base -Recurse -Filter 'migration.sql') {
        $txt = [System.IO.File]::ReadAllText($f.FullName)
        $remainingTimestampIssues += [regex]::Matches($txt, $timestampPattern).Count
        $remainingRenameIndex += [regex]::Matches($txt, '(?i)\bRENAME\s+INDEX\b').Count
    }
}

if ($remainingTimestampIssues -ne 0 -or $remainingRenameIndex -ne 0) {
    throw "A validação final encontrou problemas. Backups preservados em: $backupRoot"
}

Write-Host ''
Write-Host 'CORREÇÃO EM LOTE CONCLUÍDA' -ForegroundColor Green
Write-Host "Migrações processadas: $($files.Count)"
Write-Host "updatedAt corrigidos: $totalTimestampFixes"
Write-Host "DROP INDEX já executado removido da migração 3: $thirdMigrationDropFixes"
Write-Host "RENAME INDEX incompatíveis substituídos: $totalRenameFixes"
Write-Host 'Validação: zero updatedAt sem DEFAULT e zero RENAME INDEX nas duas pastas.'
Write-Host "Backup: $backupRoot"
Write-Host ''
Write-Host 'NÃO execute db:deploy ainda. Primeiro envie esta saída para conferirmos o resultado.'

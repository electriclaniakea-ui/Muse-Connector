<#
    terminal-ast.ps1 -- parse-only command inspector for Windows PowerShell 5.1.

    Reads UTF-8 command text from stdin, parses it with the built-in
    [System.Management.Automation.Language.Parser]::ParseInput API and writes a
    single compact UTF-8 JSON document to stdout. The input text is never
    executed, and no command is judged as allowed or denied here.

    Exit code 0 on success (even when the input has syntax errors: they are
    counted in "errors"). Any internal failure is reported on stderr with
    exit code 1 and no stdout.
#>

$ErrorActionPreference = 'Stop'

$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)


function Read-StandardInputText {
    $stream = [Console]::OpenStandardInput()
    $reader = New-Object System.IO.StreamReader($stream, $script:Utf8NoBom, $true)
    try {
        return $reader.ReadToEnd()
    }
    finally {
        $reader.Dispose()
    }
}

function Write-StandardOutputJson {
    param([string]$Json)

    $bytes = $script:Utf8NoBom.GetBytes($Json + "`n")
    $stream = [Console]::OpenStandardOutput()
    try {
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush()
    }
    finally {
        $stream.Dispose()
    }
}

function Test-Projection($block) {
    # Only pipeline properties and literal comparisons. No invocations,
    # assignments, expandable strings or computed property names.
    foreach ($part in $block.FindAll({param($n) $true}, $true)) {
        switch ($part.GetType().Name) {
            'VariableExpressionAst' { if ($part.VariablePath.UserPath -ne '_') { return $false } }
            'MemberExpressionAst' {
                if ($part.Static -or $part.Expression.GetType().Name -ne 'VariableExpressionAst' -or
                    $part.Member.GetType().Name -ne 'StringConstantExpressionAst') { return $false }
            }
            'BinaryExpressionAst' {
                if ($part.Operator.ToString() -notmatch '^[ic](eq|ne|lt|le|gt|ge)$') { return $false }
            }
            default {
                if ($part.GetType().Name -notin 'ScriptBlockExpressionAst','ScriptBlockAst','NamedBlockAst',
                    'PipelineAst','CommandExpressionAst','StringConstantExpressionAst','ConstantExpressionAst') { return $false }
            }
        }
    }
    return $true
}

try {
    $text = Read-StandardInputText

    $tokens = $null
    $parseErrors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseInput($text, [ref]$tokens, [ref]$parseErrors)

    $errorCount = 0
    if ($null -ne $parseErrors) { $errorCount = @($parseErrors).Count }

    # Resolve names only from already loaded system commands. Never discover
    # modules, applications or scripts from the submitted text.
    Import-Module Microsoft.PowerShell.Management,Microsoft.PowerShell.Utility -ErrorAction Stop
    $builtins = @{}
    Get-Command -ListImported -CommandType Cmdlet | ForEach-Object {
        if ($_.Source -like 'Microsoft.PowerShell.*') { $builtins[$_.Name] = $_.Name }
    }
    Get-Alias | ForEach-Object {
        if ($builtins.ContainsKey($_.Definition)) { $builtins[$_.Name] = $_.Definition }
    }
    $commands = New-Object System.Collections.ArrayList
    $unknown = New-Object System.Collections.ArrayList
    $projections = New-Object System.Collections.ArrayList
    foreach ($node in $ast.FindAll({param($n) $true}, $true)) {
        $line = $node.Extent.StartLineNumber
        if ($node -is [System.Management.Automation.Language.CommandAst]) {
            $name = $node.GetCommandName()
            $builtin = $null -ne $name -and $builtins.ContainsKey($name)
            if ($builtin) { $name = $builtins[$name] }
            $pipeline = $node.Parent -is [System.Management.Automation.Language.PipelineAst] -and $node.Parent.PipelineElements[0] -ne $node
            $arguments = New-Object System.Collections.ArrayList
            $projection = $false
            foreach ($element in ($node.CommandElements | Select-Object -Skip 1)) {
                $value = $null
                if ($element -is [System.Management.Automation.Language.CommandParameterAst] -and $null -eq $element.Argument) {
                    $value = '-' + $element.ParameterName
                } elseif ($element -is [System.Management.Automation.Language.ConstantExpressionAst]) {
                    $value = [string]$element.Value
                } elseif ($element -is [System.Management.Automation.Language.ExpandableStringExpressionAst] -and !$element.NestedExpressions.Count) {
                    $value = $element.Value
                } elseif ($pipeline -and $element -is [System.Management.Automation.Language.ArrayLiteralAst] -and
                          !($element.Elements | Where-Object { $_ -isnot [System.Management.Automation.Language.StringConstantExpressionAst] })) {
                    foreach ($literal in $element.Elements) { [void]$arguments.Add($literal.Value) }
                    [void]$projections.Add($element.Extent)
                    continue
                } elseif ($pipeline -and $name -in 'ForEach-Object','Where-Object' -and
                          $element -is [System.Management.Automation.Language.ScriptBlockExpressionAst] -and
                          (Test-Projection $element)) {
                    $projection = $true
                    $value = 'projection'
                    [void]$projections.Add($element.Extent)
                }
                [void]$arguments.Add($value)
            }
            [void]$commands.Add([ordered]@{
                name=$name; builtin=$builtin; pipeline=$pipeline; projection=$projection
                line=$line; args=$arguments.ToArray(); dynamic=($node.InvocationOperator.ToString() -ne 'Unknown' -or !$name)
            })
            continue
        }
        $inside = $false
        foreach ($span in $projections) {
            if ($node.Extent.StartOffset -ge $span.StartOffset -and $node.Extent.EndOffset -le $span.EndOffset) { $inside=$true; break }
        }
        if ($inside) { continue }
        $kind = $null
        if ($node.GetType().Name -notin 'ScriptBlockAst','NamedBlockAst','PipelineAst','StatementBlockAst','IfStatementAst','TryStatementAst','CatchClauseAst','CommandParameterAst','StringConstantExpressionAst','ConstantExpressionAst','ExpandableStringExpressionAst') {
            $kind=$node.GetType().Name
        }
        if ($kind) { [void]$unknown.Add(@{line=$line;kind=$kind}) }
    }
    $result = @{errors=$errorCount; commands=$commands.ToArray(); unknown=$unknown.ToArray()}
    Write-StandardOutputJson (ConvertTo-Json -InputObject $result -Depth 6 -Compress)
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}

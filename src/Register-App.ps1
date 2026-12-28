#requires -Version 7.0
#requires -Modules Microsoft.Graph.Authentication
<#
.SYNOPSIS
    Registers the Intune flight deck as a single-tenant SPA. Creates no secret.
.PARAMETER AppUrl
    Production URL, e.g. https://intune-flight-deck.vercel.app
.PARAMETER IncludeCommands
    Also request the permission behind sync, restart, lock, retire and wipe.
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][ValidatePattern('^https://[^/]+/?$')][string]$AppUrl,
    [string]$Name = 'Intune flight deck',
    [switch]$IncludeCommands
)
$ErrorActionPreference = 'Stop'
$AppUrl = $AppUrl.TrimEnd('/')
Connect-MgGraph -Scopes 'Application.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All', 'User.Read' -NoWelcome
function Graph($Method, $Path, $Body) {
    $p = @{ Method = $Method; Uri = "v1.0/$Path"; OutputType = 'PSObject' }
    if ($Body) { $p.Body = $Body | ConvertTo-Json -Depth 8; $p.ContentType = 'application/json' }
    Invoke-MgGraphRequest @p
}
$graphAppId = '00000003-0000-0000-c000-000000000000'
$want = @('DeviceManagementManagedDevices.Read.All', 'DeviceManagementConfiguration.Read.All', 'DeviceManagementApps.Read.All')
if ($IncludeCommands) { $want += 'DeviceManagementManagedDevices.PrivilegedOperations.All' }
$available = (Graph GET "servicePrincipals(appId='$graphAppId')?`$select=oauth2PermissionScopes").oauth2PermissionScopes
$access = foreach ($w in $want) {
    $s = $available | Where-Object value -EQ $w
    if (-not $s) { throw "Graph permission $w not found" }
    @{ id = $s.id; type = 'Scope' }
}
if (-not $PSCmdlet.ShouldProcess($AppUrl, "Register '$Name'")) { return }
$app = Graph POST 'applications' @{
    displayName = $Name; signInAudience = 'AzureADMyOrg'
    spa = @{ redirectUris = @("$AppUrl/", "$AppUrl/blank.html") }
    requiredResourceAccess = @(@{ resourceAppId = $graphAppId; resourceAccess = @($access) })
}
# A new app can take a few seconds to replicate.
$sp = foreach ($i in 1..6) { try { Graph POST 'servicePrincipals' @{ appId = $app.appId; appRoleAssignmentRequired = $true }; break } catch { if ($i -eq 6) { throw }; Start-Sleep 5 } }
$me = Graph GET 'me?$select=id'
$null = foreach ($i in 1..6) { try { Graph POST "servicePrincipals/$($sp.id)/appRoleAssignedTo" @{ principalId = $me.id; resourceId = $sp.id; appRoleId = [guid]::Empty }; break } catch { if ($i -eq 6) { throw }; Start-Sleep 5 } }
$tenant = (Get-MgContext).TenantId
[pscustomobject]@{
    ENTRA_CLIENT_ID = $app.appId
    ENTRA_TENANT_ID = $tenant
    AdminConsentUrl = "https://login.microsoftonline.com/$tenant/adminconsent?client_id=$($app.appId)&redirect_uri=$([uri]::EscapeDataString("$AppUrl/"))"
} | Format-List

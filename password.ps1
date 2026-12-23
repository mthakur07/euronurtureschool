$secret = Read-Host "New staff password (at least 14 characters)" -AsSecureString
if ($secret.Length -lt 14) { throw "Password too short" }
$env:NEW_STAFF_SECRET = [System.Net.NetworkCredential]::new("",$secret).Password
try {
 node --input-type=module -e "import {hash} from './server.mjs'; console.log('STAFF_HASH='+await hash(process.env.NEW_STAFF_SECRET))"
} finally {
 Remove-Item Env:NEW_STAFF_SECRET
}

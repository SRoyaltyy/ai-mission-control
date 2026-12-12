# Opens a private SSH tunnel to your 24/7 Oracle Cloud Chromium fleet (http://localhost:3000)
$ip = "134.185.93.227"
$key = "C:\Users\user\.ssh\aimc_oracle_ed25519"
Write-Host "Starting encrypted tunnel to 24/7 Cloud Chromium at http://localhost:3000 ..." -ForegroundColor Cyan
Write-Host "Keep this window open while signing into your 5 AI tabs; you can close it once signed in (the cloud browser keeps running 24/7!)." -ForegroundColor Yellow
Start-Process "http://localhost:3000"
ssh -i $key -N -L 3000:127.0.0.1:3000 ubuntu@$ip

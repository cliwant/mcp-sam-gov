# OpenAI Secure MCP Tunnel Runbook

This runbook connects the Docker-hosted SAM.gov MCP server to supported OpenAI
products, including ChatGPT, without publishing the MCP endpoint. It covers
setup, key handling, verification, and renewal of an expiring runtime key.

## What the tunnel does

ChatGPT and Dot run in OpenAI's cloud, so they cannot directly reach a private
address such as a Toaster LAN IP. OpenAI's `tunnel-client` runs on a host that
can reach the MCP server, opens an outbound HTTPS connection to OpenAI, and
forwards MCP requests to the one server URL configured for this deployment.
The tunnel does not expose the host's shell, Docker socket, files, or arbitrary
network ports. No inbound firewall port is needed.

This keeps the deployment to one MCP server container. `tunnel-client` is a
separate host process that relays requests to that container; it is not another
MCP server container.

```text
ChatGPT / Dot -> OpenAI Secure MCP Tunnel -> tunnel-client on Toaster
                                            -> http://<TOASTER_LAN_IP>:3000/mcp
```

The MCP server's HTTP transport does not implement application authentication.
Keep its existing LAN/VPN restrictions in place and do not publish the MCP
endpoint directly to the public internet. The runtime API key authenticates
`tunnel-client` to OpenAI's tunnel service; it is not a SAM.gov key or a model
API key.

Codex clients that can already reach Toaster over the LAN or VPN can continue
to connect directly to the MCP HTTP endpoint. They do not need the tunnel for
that route.

## OpenAI Platform setup

1. In [Platform Tunnels](https://platform.openai.com/settings/organization/tunnels),
   select the intended Platform organization and create or open the tunnel.
2. Associate it with the ChatGPT workspace that should be allowed to use it.
   The tunnel, its workspace association, and the ChatGPT plugin connection are
   separate from the Docker deployment.
3. Copy the tunnel ID (`tunnel_…`). The ID is not a credential, but do not put
   account-specific IDs in this repository.
4. Leave **Restrict client network access** off for initial setup. That setting
   filters requests by their recognized source network; it does not choose the
   Toaster address. If enabled, unknown or non-allowlisted source networks can
   be denied. Only enable it after confirming which source CIDRs the OpenAI
   client requests will use.

## Create and store the runtime key

Create a new key at [Platform API keys](https://platform.openai.com/settings/organization/api-keys).
The API keys page can also list keys used for model access; do not reuse one of
those existing keys.

- Choose **Owned by you** for a personal deployment, or use a service account
  only after it has been granted access to this tunnel.
- Choose the existing/default project if the form requires a project.
- Choose **Restricted**, then grant only **Tunnels Read** and **Tunnels Use**.
  Do not choose **All**, **Read only**, or an Admin API key.
- Set an expiration you can track. An expired or revoked key stops the tunnel
  client from connecting; the Docker server and its direct LAN/VPN clients can
  continue to run.

On Toaster, enter the key through the hidden-input helper. It stores the secret
outside the repository with owner-only file permissions:

```bash
~/.local/bin/store-sam-gov-tunnel-key
```

For another checkout, the maintained helper is
[`scripts/store-openai-tunnel-runtime-key.sh`](../scripts/store-openai-tunnel-runtime-key.sh).
Never paste the runtime key into chat, a ticket, a command argument, or source
control.

The configured file path is:

```text
$HOME/.config/tunnel-client/credentials/sam-gov-runtime-key
```

## Start and verify the client

The `tunnel-client` process must stay running for ChatGPT discovery and tool
calls. On the Toaster used for this deployment, the binary is installed at
`/home/streamedge/.local/bin/tunnel-client` (`$HOME/.local/bin/tunnel-client`).
Install the current supported binary from Platform Tunnels or the [official
releases](https://github.com/openai/tunnel-client/releases/latest). On a fresh
host, use OpenAI's documented release-verification steps before installing it.

The current profile and state files on Toaster are:

| Purpose | Path |
| --- | --- |
| Runtime profile (tunnel ID, key-file reference, private MCP URL) | `/home/streamedge/.config/tunnel-client/profiles/sam-gov.yaml` |
| Runtime API key | `/home/streamedge/.config/tunnel-client/credentials/sam-gov-runtime-key` |
| Runtime log | `/home/streamedge/.local/state/tunnel-client/logs/sam-gov.log` |
| Loopback health URL file (the port can change) | `/home/streamedge/.local/state/tunnel-client/health/sam-gov.url` |

The config directories and key are owner-only on Toaster. Keep the profile
private too: it contains the tunnel ID and internal MCP address. Do not copy
the profile or key into the repository or paste either file into chat. The
runtime key is a secret; inspect only its file metadata when checking that it
exists, for example with `stat`, never with `cat`.

The running tunnel is a CLI-managed native runtime, not a separate executable
or a systemd unit. The executable is `tunnel-client`; the alias `sam-gov`
identifies its managed process. Docker's restart policy applies to the MCP
container, not this host process. If Toaster reboots and the tunnel runtime is
not running, reconnect it with the command below. To have the host start it
automatically after every reboot, install a separately maintained systemd
service; no such unit is currently installed.

Use the same tunnel ID, the runtime-key file reference, and the private MCP
URL. Replace `<TOASTER_LAN_IP>` with the address the tunnel host uses to reach
the MCP container:

```bash
"$HOME/.local/bin/tunnel-client" runtimes connect \
  --alias sam-gov \
  --profile sam-gov \
  --tunnel-id '<TUNNEL_ID>' \
  --runtime-api-key "file:$HOME/.config/tunnel-client/credentials/sam-gov-runtime-key" \
  --mcp-server-url 'http://<TOASTER_LAN_IP>:3000/mcp'

"$HOME/.local/bin/tunnel-client" runtimes status sam-gov
```

Useful checks on Toaster:

```bash
docker ps --filter name=mcp-sam-gov
docker inspect --format 'restart={{.HostConfig.RestartPolicy.Name}} ports={{json .NetworkSettings.Ports}}' mcp-sam-gov
"$HOME/.local/bin/tunnel-client" runtimes status sam-gov
stat -c '%A %U:%G %n' "$HOME/.config/tunnel-client/credentials/sam-gov-runtime-key"
```

The current Docker container is named `mcp-sam-gov`, uses image
`mcp-sam-gov:feat-docker-image`, listens on MCP HTTP port 3000, and has the
`unless-stopped` restart policy. Docker publishes it on Toaster's configured
LAN address. Read the actual address from the private profile or `docker
inspect`; it is intentionally not recorded in this repository. The container
can be recreated from the fork checkout using the Docker instructions in the
repository [README](../README.md#-path-5--docker-with-remote-streamable-http).

## Check MCP request logs

The server's structured logs go to stderr, so Docker captures them. After
deploying a build with request logging, follow recent requests on Toaster with:

```bash
docker logs --since 10m -f mcp-sam-gov
```

At the default `MCP_LOG_LEVEL=info`, each completed tool call produces a JSON
record with its tool name, success/error outcome, elapsed time, and (for errors)
a safe error category. This is the clearest confirmation that a ChatGPT request
reached the MCP server and invoked a tool. It intentionally omits tool arguments,
returned data, headers, and client IP addresses.

For HTTP troubleshooting, set `MCP_LOG_LEVEL=debug` in the container's
environment and recreate the container. Debug records add HTTP method, route,
response status, MCP method, and tool name; they still omit request and response
contents. Restore `info` after troubleshooting to keep routine logs concise.

The logging-enabled image was deployed to Toaster on 2026-12-12, preserving the
container's published port and `unless-stopped` restart policy. A local,
read-only `api_key_status` call was used to confirm that the new image emitted a
successful `mcp_tool_call` log record. The OpenAI Platform Usage dashboard may
take time to display recent activity and is not an authoritative log of MCP
tool calls; use the server's Docker logs to confirm that a tool reached this
container.

To reconnect the host runtime after a reboot or an intentional stop, use the
same values stored in the profile. Replace the placeholders locally; do not
commit the resulting command or profile because it includes private network
details:

```bash
"$HOME/.local/bin/tunnel-client" runtimes connect \
  --alias sam-gov \
  --profile sam-gov \
  --profile-dir "$HOME/.config/tunnel-client/profiles" \
  --tunnel-id '<TUNNEL_ID>' \
  --runtime-api-key "file:$HOME/.config/tunnel-client/credentials/sam-gov-runtime-key" \
  --mcp-server-url 'http://<TOASTER_LAN_IP>:3000/mcp'
"$HOME/.local/bin/tunnel-client" runtimes status sam-gov
```

To stop it intentionally, run
`"$HOME/.local/bin/tunnel-client" runtimes stop sam-gov`. Starting the MCP
container alone does not start the tunnel runtime, and stopping the tunnel
does not stop LAN/VPN clients from reaching the MCP container.

If using a named profile outside the managed-runtime command, validate it with:

```bash
"$HOME/.local/bin/tunnel-client" doctor --profile sam-gov --explain
```

Confirm that runtime status reports the process running and healthy. The
optional health endpoint defaults to `http://127.0.0.1:8080/readyz` when the
client uses the default health listener. Do not expose its health UI or metrics
listener to the LAN unless you intentionally configure a trusted probe.

## Connect ChatGPT and Dot

After the local runtime is healthy, create and test the custom MCP connection
in ChatGPT on the web:

1. Open [ChatGPT Plugins](https://chatgpt.com/plugins) in a web browser (not
   the Platform plugin-submission dashboard), then select **+** and **Add
   custom MCP server**.
2. Enter a name and choose **Tunnel** under Connection. Select the existing
   tunnel or enter its tunnel ID.
3. Set server authentication to **No authentication**; this MCP server has no
   application auth. The tunnel client uses its separate runtime key.
4. Acknowledge the risk notice and create the plugin. Review the discovered
   tools, then ask ChatGPT to make a read-only SAM.gov search to verify the
   complete path.

Custom MCP connection creation and testing are currently documented for
ChatGPT on the web; OpenAI says a custom MCP server cannot be added directly
from mobile. However, Dot can use ChatGPT plugin connections that are already
connected, subject to the same permissions. First create and test this
connection in ChatGPT web, then enable the app for Dot under its Plugins
settings. Other ChatGPT surfaces can use it only if they support the shared
connection. Codex on Toaster can continue to use its direct LAN/VPN MCP
configuration independently of ChatGPT. See OpenAI's [Dot connection
FAQ](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs).

Account availability is a separate gate from tunnel setup. The current Help
Center describes full custom MCP connection setup on ChatGPT web for Business
and Enterprise/Edu workspaces; other rollout paths or limits may differ. Check
whether **Add custom MCP server** is available in the intended workspace's
Plugins page before treating the tunnel as usable from that account. See
[developer setup](https://developers.openai.com/api/docs/guides/custom-mcp-server)
and [Help Center availability](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).

## Renew an expiring key

Renew before the current key expires to avoid an interruption:

1. Create a replacement restricted key with **Tunnels Read** and **Tunnels
   Use**, for the same organization and tunnel. Do not create an Admin key.
2. On Toaster, replace the local secret without displaying it:

   ```bash
   ~/.local/bin/store-sam-gov-tunnel-key --replace
   ```

   In a fresh checkout, use `scripts/store-openai-tunnel-runtime-key.sh
   --replace` instead.
3. Restart the managed runtime so it reads the replacement key, then check
   status:

   ```bash
   "$HOME/.local/bin/tunnel-client" runtimes stop sam-gov
   "$HOME/.local/bin/tunnel-client" runtimes connect \
     --alias sam-gov \
     --profile sam-gov \
     --tunnel-id '<TUNNEL_ID>' \
     --runtime-api-key "file:$HOME/.config/tunnel-client/credentials/sam-gov-runtime-key" \
     --mcp-server-url 'http://<TOASTER_LAN_IP>:3000/mcp'
   "$HOME/.local/bin/tunnel-client" runtimes status sam-gov
   ```

4. After the new runtime is healthy and the ChatGPT tool call succeeds, revoke
   the old key in Platform API keys.

The tunnel ID and MCP URL normally stay the same during key renewal. If the
tunnel itself is deleted and recreated, update the local runtime and the
ChatGPT plugin to use the new tunnel ID.

## Cost and billing

As of 2026-12-12, OpenAI's public Secure MCP Tunnel documentation lists
permissions and service limits but does not publish a tunnel-specific price or
explicitly state that the service is free. Treat the tunnel charge as
unconfirmed and check Platform billing or OpenAI Support before production
use. The runtime key authenticates tunnel traffic; it does not itself make
model API calls. Model API usage, if separately invoked, is billed separately
from the ChatGPT subscription.

## Troubleshooting

- **Tunnel is not visible in ChatGPT:** verify that the tunnel is associated
  with the intended ChatGPT workspace and that the connector operator has
  Tunnels Read + Use.
- **`doctor` or runtime status reports authentication/permission errors:**
  check that the key file contains a current restricted key with Tunnels Read
  + Use, and that it belongs to the intended Platform organization.
- **Client is not ready:** confirm the Docker endpoint is reachable from the
  host and rerun `~/.local/bin/tunnel-client doctor --profile sam-gov --explain`.
- **Calls are denied by a network policy:** check whether **Restrict client
  network access** is enabled and whether the request source network is in its
  allowlist.
- **ChatGPT lacks “Add custom MCP server”:** check account/workspace plan and
  admin controls; a Platform tunnel alone does not enable ChatGPT custom MCP.
- **You see “Submit a plugin” in Platform:** that is the separate public
  directory submission flow for a packaged plugin; it is not how to install
  this private tunnel. For a private server, use ChatGPT web's Plugins page and
  **Add custom MCP server** if the account/workspace is eligible. The mobile
  plugin directory can browse and install available plugins, but custom MCP
  server setup is web-only. See [plugin submission requirements](https://developers.openai.com/plugins/deploy/submission)
  and [ChatGPT custom MCP availability](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt).

## References

- [OpenAI Secure MCP Tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
- [OpenAI tunnel-client end-user guide](https://github.com/openai/tunnel-client/blob/master/docs/end-user-guide.md)
- [OpenAI custom MCP setup](https://developers.openai.com/api/docs/guides/custom-mcp-server)
- [OpenAI ChatGPT custom MCP availability](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
- [OpenAI Dot connection FAQ](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs)

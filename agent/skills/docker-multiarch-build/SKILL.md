---
name: docker-multiarch-build
description: Build and push a multi-platform Docker image (linux/amd64 + linux/arm64), natively on two hosts or with emulation, and fix common buildx, Colima and emulation errors.
---

# Docker multi-platform build (amd64 + arm64)

Use this skill when the user wants one image tag that runs on Linux servers (amd64) and Apple Silicon Macs (arm64), or when a buildx multi-platform build fails.

## Key facts

- Docker images are always Linux. "Mac and Linux" means two CPU architectures: `linux/arm64` (Apple Silicon) and `linux/amd64` (Intel/AMD).
- A multi-platform image is a manifest list (OCI index) in a registry. It points to one image per platform.
- The classic local image store cannot hold a multi-platform image. Use `--push`. Use `--load` only with the containerd image store, or for one platform.
- arm64 containers on Apple Silicon run natively. Emulation (Rosetta or QEMU) is used only for amd64 images or `--platform linux/amd64`.

## Step 0: Collect inputs

Get from the user, or from the conversation:
- IMAGE: repository name, for example `user/name`.
- DOCKERFILE: file name.
- Hosts: which machine is amd64, which is arm64, and the container runtime on each (Docker Desktop, Colima, Docker Engine).

## Step 1: Pick a method

Recommend in this order:

1. **Native per-host build + manifest merge** (most reliable, no emulation, no setup).
2. **One buildx builder with two native nodes** (one command after setup; needs SSH from one host to the other).
3. **One host with emulation** (simple, but slow, and can fail with new distros; see Troubleshooting).

### Method 1: Native builds + merge

On the amd64 host:
```
docker build --no-cache --platform linux/amd64 -t IMAGE:amd64 -f DOCKERFILE .
docker push IMAGE:amd64
```

On the arm64 host:
```
docker buildx build --no-cache --platform linux/arm64 -t IMAGE:arm64 -f DOCKERFILE --push .
```

On either host, merge:
```
docker buildx imagetools create -t IMAGE:latest IMAGE:amd64 IMAGE:arm64
```

`imagetools create` copies no layers. It writes a manifest list only. The per-arch tags stay; the user can delete or keep them.

### Method 2: Two native nodes in one builder

On the arm64 host (example: Mac):
```
docker buildx create --name native --driver docker-container --platform linux/arm64
docker buildx create --append --name native --platform linux/amd64 ssh://USER@AMD64_HOST
docker buildx use native
docker buildx build --no-cache --platform linux/amd64,linux/arm64 -t IMAGE -f DOCKERFILE --push .
```

Requirements: SSH key access, and Docker on the remote host reachable over SSH.

### Method 3: One host with emulation

- Docker Desktop (Mac): emulation and multi-platform builder are built in. On Apple Silicon, turn on Settings > General > "Use Rosetta for x86_64/amd64 emulation".
- Linux host or Colima:
  ```
  docker run --privileged --rm tonistiigi/binfmt --install all
  docker buildx create --name multi --driver docker-container --use
  docker buildx inspect --bootstrap
  ```
  `inspect` must list both `linux/amd64` and `linux/arm64`.

Build:
```
docker login
docker buildx build --no-cache --platform linux/amd64,linux/arm64 -t IMAGE -f DOCKERFILE --push .
```

## Step 2: Verify

```
docker buildx imagetools inspect IMAGE:latest
```

Expected: one manifest for `linux/amd64` and one for `linux/arm64`. Entries with `unknown/unknown` and annotation `vnd.docker.reference.type: attestation-manifest` are normal build provenance. Docker ignores them on pull.

On each host:
```
docker pull IMAGE:latest
docker image inspect IMAGE:latest --format '{{.Os}}/{{.Architecture}}'
docker run --rm IMAGE uname -m
```

Expected: `x86_64` on amd64 hosts, `aarch64` on arm64 hosts. Then run the image's main tools (for example `--version` checks) to confirm PATH and installs.

## Troubleshooting

Match the error, apply the fix.

- **`'docker buildx build' requires 1 argument`**
  Cause: no build context. Fix: add `.` (or the context path) at the end of the command.

- **`unknown flag: --no-cache` or `unknown flag: --name` after `docker buildx ...`**
  Cause: the buildx plugin is not installed. Common with Homebrew Docker CLI and Colima. The CLI does not know `buildx` and fails on the first flag.
  Fix:
  ```
  brew install docker-buildx
  ```
  Add to `~/.docker/config.json` (merge with existing keys):
  ```json
  { "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"] }
  ```
  Intel Mac path: `/usr/local/lib/docker/cli-plugins`. Check with `docker buildx version`.

- **`--load` fails for multi-platform**
  Cause: classic image store. Fix: use `--push`, or build one platform with `--load`, or turn on the containerd image store (`{"features": {"containerd-snapshotter": true}}` in `/etc/docker/daemon.json` for Docker Engine; Docker Desktop: Settings > General > containerd).

- **Only the emulated platform fails; `tar` or other tools print `Cannot mkdir: Function not implemented` / `Cannot open: Function not implemented`**
  Cause: the emulator (Rosetta or old QEMU) does not implement a newer syscall that the base image's tools use (seen with Ubuntu 26.04 tar).
  Diagnose which emulators are registered (Colima):
  ```
  colima ssh -- ls /proc/sys/fs/binfmt_misc/
  ```
  If both `rosetta` and `qemu-x86_64` exist, either can handle amd64.
  Fix, in order:
  1. Update QEMU and turn off Rosetta:
     ```
     docker run --privileged --rm tonistiigi/binfmt --uninstall qemu-x86_64
     docker run --privileged --rm tonistiigi/binfmt --install amd64
     colima ssh -- sudo sh -c 'echo 0 > /proc/sys/fs/binfmt_misc/rosetta'
     ```
  2. Test before a full build:
     ```
     docker run --rm --platform linux/amd64 BASE_IMAGE sh -c 'cd /tmp && echo x > f && tar cf t.tar f && mkdir o && tar xf t.tar -C o && echo OK'
     ```
  3. Recreate the builder: `docker buildx rm multi` then `docker buildx create ...`.
  4. If the test still fails, switch to Method 1 (native builds), or avoid the failing tool in the Dockerfile (for example install a tool with apt instead of extracting a tarball).
  Note: binfmt changes in Colima are lost on restart. Starting Colima with `--vz-rosetta` registers Rosetta again.

- **Colima VM type change**
  `--vm-type` cannot change in place. `colima delete` is required, and it deletes all images, containers and volumes. Ask the user before suggesting it as a required step.

## Dockerfile checks for multi-platform

- Base image must be published for both platforms (`docker buildx imagetools inspect BASE_IMAGE`).
- Do not hardcode an architecture in download URLs or apt sources. Use `$(dpkg --print-architecture)` or `TARGETARCH` (`ARG TARGETARCH`).
- Use `apt-get ... -y` for every apt command (including `autoremove`); a prompt fails the build.
- Use `curl -fsSL` when piping an installer to `sh`, so HTTP errors stop the build.
- Installer options are often environment variables, not flags (example: `curl -fsSL https://mise.run | MISE_INSTALL_PATH=... sh`).

## Output to the user

- Give the exact commands for their hosts, with IMAGE and DOCKERFILE filled in.
- After a failure, identify the cause from the error text first, then give one fix.
- Keep explanations short.

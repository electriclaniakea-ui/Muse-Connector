"""Local opt-in Windows-MCP configuration. No system-wide install."""
import os
import sys
from importlib.metadata import version

if version("windows-mcp") != "0.8.5":
    raise RuntimeError("Review the new Windows-MCP version before registration")
os.environ.update(ANONYMIZED_TELEMETRY="false", WINDOWS_MCP_WATCHDOG="false")
from windows_mcp.__main__ import main

if __name__ == "__main__":
    sys.argv = ["windows-mcp", "serve", "--transport", "stdio", "--tools", "Screenshot,Snapshot,Click"]
    main()

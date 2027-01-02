"""ultimate-dashboard: the dashboard page ships as desktop/ and dashboard/ assets; this module only lets Hermes load the plugin."""

from hermes_sdk import Plugin

plugin = Plugin()  # empty on purpose: desktop/plugin.js and dashboard/ are discovered by folder, nothing is declared agent-side

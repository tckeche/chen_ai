#!/bin/bash
# Runs the checks and writes the reward where the verifier looks for it.
mkdir -p /logs/verifier
python3 /tests/test_outputs.py

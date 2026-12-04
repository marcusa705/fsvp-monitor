"""Vettly monthly supplier reporting package generator.

Pipeline:  load (read + validate)  ->  aggregate (classify + summarise)
           ->  assumptions  ->  render (HTML, then PDF).

Each stage is a pure function over plain data so it can be tested in isolation.
"""

__version__ = "1.0.0"
